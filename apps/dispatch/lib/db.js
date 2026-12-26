'use strict';
/** SQLite via node:sqlite. Migrations run idempotently at startup. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');

let db = null;

function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS shipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, title TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '', amount_cents INTEGER, due_on TEXT, case_ref TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
      unit_key TEXT NOT NULL DEFAULT '', email_on INTEGER NOT NULL DEFAULT 0, post_on INTEGER NOT NULL DEFAULT 0,
      registered TEXT NOT NULL DEFAULT 'none' CHECK (registered IN ('none', 'einwurf', 'einschreiben')), channels_manual INTEGER NOT NULL DEFAULT 0,
      check_json TEXT NOT NULL DEFAULT '', reviewed_by TEXT, reviewed_at TEXT, discarded_at TEXT,
      archive_state TEXT NOT NULL DEFAULT '', archive_error TEXT NOT NULL DEFAULT '', proof_ref TEXT NOT NULL DEFAULT '', proof_stamp TEXT NOT NULL DEFAULT '',
      case_noted TEXT NOT NULL DEFAULT '', body_format TEXT NOT NULL DEFAULT 'text', period_from TEXT, period_to TEXT, tenant TEXT NOT NULL DEFAULT '', external_key TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_shipments_external ON shipments(created_by, external_key) WHERE external_key IS NOT NULL;
    -- one automatic reminder per tenancy and rent step, whoever sends it (lib/rent-notice.js)
    CREATE UNIQUE INDEX IF NOT EXISTS idx_shipments_auto ON shipments(external_key) WHERE substr(external_key, 1, 10) = 'auto-rent:';
    CREATE TABLE IF NOT EXISTS recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT, shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      contact TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', street TEXT NOT NULL DEFAULT '',
      zip TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT 'Deutschland'
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      file TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, pages INTEGER NOT NULL, sha256 TEXT NOT NULL,
      document_ref TEXT NOT NULL DEFAULT '', main INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, shipment_id INTEGER NOT NULL REFERENCES shipments(id), recipient_id INTEGER,
      channel TEXT NOT NULL CHECK (channel IN ('email', 'post')), registered TEXT NOT NULL DEFAULT 'none',
      state TEXT NOT NULL CHECK (state IN ('geplant', 'läuft', 'gesendet', 'zugestellt', 'fehlgeschlagen', 'unklar', 'angehalten', 'storniert')),
      token TEXT NOT NULL UNIQUE, to_name TEXT NOT NULL DEFAULT '', to_address TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '', external_id TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL DEFAULT '', price_cents INTEGER,
      sent_at TEXT, delivered_at TEXT, error TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL, looked_at TEXT, lookup TEXT NOT NULL DEFAULT '',
      started_at TEXT, balance_before INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    -- Exactly once, enforced by the database: one live delivery per shipment, channel and recipient (post: one letter per shipment).
    CREATE UNIQUE INDEX IF NOT EXISTS idx_deliveries_once ON deliveries(shipment_id, channel, ifnull(recipient_id, 0))
      WHERE state NOT IN ('fehlgeschlagen', 'storniert');
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      at TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, seen_at TEXT NOT NULL);
  `);
  // how the letter is printed; black and white on one side as before (22.12.2026)
  const known = new Set(conn.prepare('PRAGMA table_info(shipments)').all().map((c) => c.name));
  for (const name of ['color', 'duplex']) if (!known.has(name)) conn.exec(`ALTER TABLE shipments ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
  // a letter written here: what was typed and its Google Doc (26.12.8)
  if (!known.has('letter')) conn.exec("ALTER TABLE shipments ADD COLUMN letter TEXT NOT NULL DEFAULT ''");
  // the last day a shipment may still go out, set by the app that made it (26.12.14)
  if (!known.has('valid_until')) conn.exec('ALTER TABLE shipments ADD COLUMN valid_until TEXT');
  // shipments of earlier versions stay plain text and go out as before
  if (!known.has('body_format')) conn.exec("ALTER TABLE shipments ADD COLUMN body_format TEXT NOT NULL DEFAULT 'text'");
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

/** All or nothing; nested calls join the outer transaction. */
let depth = 0;
function tx(fn) {
  const conn = getDb();
  if (depth) return fn();
  conn.exec('BEGIN IMMEDIATE'); depth += 1;
  try { const out = fn(); conn.exec('COMMIT'); return out; } catch (e) { conn.exec('ROLLBACK'); throw e; } finally { depth -= 1; }
}

const nowIso = () => new Date().toISOString();
const addEvent = (shipmentId, actor, text) => getDb().prepare('INSERT INTO events (shipment_id, at, actor, text) VALUES (?, ?, ?, ?)').run(shipmentId, nowIso(), actor, String(text).slice(0, 500));

module.exports = { getDb, closeDb, tx, nowIso, addEvent, DB_PATH };
