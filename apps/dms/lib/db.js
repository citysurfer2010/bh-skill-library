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

    -- Kategorien (21.12.2026): Haupt- und Unterkategorie, als Daten. Unterkategorien unter „Immobilien“ tragen die Ablage-Art im Immobilienordner.
    CREATE TABLE IF NOT EXISTS categories (code TEXT PRIMARY KEY, label TEXT NOT NULL, parent TEXT REFERENCES categories(code) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, hint TEXT NOT NULL DEFAULT '');
    -- Dokumente: Nummer D + 6 Ziffern, Datei bleibt in Drive (Link), hier die Metadaten.
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, owner TEXT NOT NULL,
      drive_id TEXT NOT NULL UNIQUE, drive_url TEXT NOT NULL DEFAULT '', original_id TEXT, file_name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', size_bytes INTEGER,
      folder_id TEXT, folder_path TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'drive_inbox', source_ref TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'filed', 'review', 'error')), problem TEXT NOT NULL DEFAULT '', tries INTEGER NOT NULL DEFAULT 0,
      main_cat TEXT REFERENCES categories(code) ON DELETE SET NULL, sub_cat TEXT REFERENCES categories(code) ON DELETE SET NULL, doc_type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', sender_name TEXT NOT NULL DEFAULT '', sender_iban TEXT NOT NULL DEFAULT '', creditor TEXT NOT NULL DEFAULT '',
      doc_date TEXT, received_at TEXT NOT NULL, due_on TEXT, invoice_no TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'EUR',
      net_cents INTEGER, tax_cents INTEGER, gross_cents INTEGER, tax_rate REAL, labor_cents INTEGER,
      property TEXT NOT NULL DEFAULT '', contract TEXT NOT NULL DEFAULT '', contract_no TEXT NOT NULL DEFAULT '', payment_id INTEGER, person TEXT NOT NULL DEFAULT '',
      text_excerpt TEXT NOT NULL DEFAULT '', uncertain TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
    CREATE INDEX IF NOT EXISTS idx_documents_main ON documents(main_cat, doc_date);
    -- Je Person: Eingangsordner, Ablage-Wurzel, Immobilien-Wurzeln, Ordner-Cache (Pfad → Drive-Id).
    CREATE TABLE IF NOT EXISTS watch (user_email TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'admin', inbox_id TEXT, inbox_name TEXT,
      archive_id TEXT, property_roots TEXT NOT NULL DEFAULT '[]', last_run TEXT, last_result TEXT);
    CREATE TABLE IF NOT EXISTS folders (user_email TEXT NOT NULL, path TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (user_email, path));
  `);
  // 21.12.2026: packages (an owners' meeting invitation with its statements) and the property a document belongs to
  const cols = new Set(conn.prepare('PRAGMA table_info(documents)').all().map((c) => c.name));
  for (const [c, def] of [['parent_id', 'INTEGER REFERENCES documents(id) ON DELETE SET NULL'], ['pages', "TEXT NOT NULL DEFAULT ''"], ['property_key', "TEXT NOT NULL DEFAULT ''"], ['property_label', "TEXT NOT NULL DEFAULT ''"], ['plan_name', "TEXT NOT NULL DEFAULT ''"], ['plan_path', "TEXT NOT NULL DEFAULT ''"], ['plan_problem', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.has(c)) conn.exec(`ALTER TABLE documents ADD COLUMN ${c} ${def}`);
  }
  conn.exec('CREATE INDEX IF NOT EXISTS idx_documents_property ON documents(property_key); CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents(parent_id);');
  require('./categories').seed(conn);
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

module.exports = { getDb, closeDb, nowIso, DB_PATH };
