'use strict';
/** SQLite via node:sqlite (no native build step). Migrations run idempotently at startup. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');

let db = null;

function migrate(conn) {
  conn.exec(`
    -- API-Keys externer Clients. Gespeichert wird nur der SHA-256-Hash, nie der Klartext.
    CREATE TABLE IF NOT EXISTS api_keys (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      key_hash     TEXT NOT NULL UNIQUE,
      key_prefix   TEXT NOT NULL,
      owner_id     TEXT NOT NULL,
      label        TEXT NOT NULL,
      scopes       TEXT NOT NULL,
      created_at   TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_api_keys_owner ON api_keys(owner_id) WHERE revoked_at IS NULL;

    -- Kontakte (21.12.2026): Person oder Firma, feste Nummer C + 6 Ziffern aus der id.
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, type TEXT NOT NULL CHECK (type IN ('person', 'company')),
      name TEXT NOT NULL, first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', salutation TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', mobile TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
      street TEXT NOT NULL DEFAULT '', zip TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT 'Deutschland',
      iban TEXT NOT NULL DEFAULT '', bic TEXT NOT NULL DEFAULT '', vat_id TEXT NOT NULL DEFAULT '', tax_no TEXT NOT NULL DEFAULT '',
      customer_no TEXT NOT NULL DEFAULT '', roles TEXT NOT NULL DEFAULT '', aliases TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts(name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_contacts_iban ON contacts(iban) WHERE iban != '';
    -- Verknüpfungen: Person arbeitet bei Firma, Ansprechpartner, Familie, verbunden. Gespeichert einmal, gelesen in beide Richtungen.
    CREATE TABLE IF NOT EXISTS contact_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT, contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      other_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, relation TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, UNIQUE (contact_id, other_id, relation), CHECK (contact_id != other_id)
    );
    -- Vorschläge aus der Finanz-App (Zahlungsempfänger, Gegenparteien der Buchungen): bestätigen legt einen Kontakt an.
    CREATE TABLE IF NOT EXISTS suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, iban TEXT NOT NULL DEFAULT '', type TEXT NOT NULL,
      sources TEXT NOT NULL DEFAULT '', hits INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, last_on TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')), contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );
    -- Addresses with history (22.12.2026), see lib/addresses.js. valid_from NULL = start unknown, valid_to = last day,
    -- ended_on = end set by hand (kept even when a following address moves valid_to earlier).
    CREATE TABLE IF NOT EXISTS contact_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, street TEXT NOT NULL DEFAULT '', zip TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '', addition TEXT NOT NULL DEFAULT '', valid_from TEXT, valid_to TEXT, ended_on TEXT,
      note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_addresses_contact ON contact_addresses(contact_id, kind, valid_from);
  `);
  takeOverAddresses(conn);
}

/** Once (user_version 1): the addresses kept at the contact become the first entry of its history. Empty ones are skipped. */
function takeOverAddresses(conn) {
  if (conn.prepare('PRAGMA user_version').get().user_version >= 1) return;
  inTransaction(conn, () => {
    conn.exec(`INSERT INTO contact_addresses (contact_id, kind, street, zip, city, country, created_at, updated_at)
      SELECT id, 'main', street, zip, city, country, created_at, updated_at FROM contacts
      WHERE street != '' OR zip != '' OR city != '' OR country NOT IN ('', 'Deutschland')`);
    conn.exec('PRAGMA user_version = 1');
  });
}

function inTransaction(conn, fn) {
  conn.exec('BEGIN IMMEDIATE');
  try { const out = fn(); conn.exec('COMMIT'); return out; } catch (e) { conn.exec('ROLLBACK'); throw e; }
}

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function closeDb() {
  if (db) db.close();
  db = null;
}

const nowIso = () => new Date().toISOString();

const tx = (fn) => inTransaction(getDb(), fn);

module.exports = { getDb, closeDb, tx, nowIso, DB_PATH };
