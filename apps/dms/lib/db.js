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

    -- Hauptkategorien (21.12.2026) als Daten; die Spalte parent bleibt im Schema, wird aber nicht mehr gefüllt.
    CREATE TABLE IF NOT EXISTS categories (code TEXT PRIMARY KEY, label TEXT NOT NULL, parent TEXT REFERENCES categories(code) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, hint TEXT NOT NULL DEFAULT '');
    -- Dokumente: Nummer D + 6 Ziffern, Datei bleibt in Drive (Link), hier die Metadaten.
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, owner TEXT NOT NULL,
      drive_id TEXT NOT NULL UNIQUE, drive_url TEXT NOT NULL DEFAULT '', original_id TEXT, file_name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', size_bytes INTEGER,
      folder_id TEXT, folder_path TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'drive_inbox', source_ref TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'filed', 'review', 'error')), problem TEXT NOT NULL DEFAULT '', tries INTEGER NOT NULL DEFAULT 0,
      main_cat TEXT REFERENCES categories(code) ON DELETE SET NULL, doc_type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', sender_name TEXT NOT NULL DEFAULT '', sender_iban TEXT NOT NULL DEFAULT '',
      doc_date TEXT, received_at TEXT NOT NULL, due_on TEXT, invoice_no TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'EUR',
      net_cents INTEGER, tax_cents INTEGER, gross_cents INTEGER, tax_rate REAL, labor_cents INTEGER,
      contract_no TEXT NOT NULL DEFAULT '',
      text_excerpt TEXT NOT NULL DEFAULT '', uncertain TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
    CREATE TABLE IF NOT EXISTS split_plans (owner TEXT NOT NULL, drive_id TEXT NOT NULL, plan TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (owner, drive_id));
    CREATE INDEX IF NOT EXISTS idx_documents_main ON documents(main_cat, doc_date);
    -- Je Person: Eingangsordner, Ablage-Wurzel, Ordner-Cache (die Immobilien-Wurzeln liegen im Google-Skill, google_drive_places) (Pfad → Drive-Id).
    CREATE TABLE IF NOT EXISTS watch (user_email TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'admin', inbox_id TEXT, inbox_name TEXT,
      archive_id TEXT, last_run TEXT, last_result TEXT);
    CREATE TABLE IF NOT EXISTS folders (user_email TEXT NOT NULL, path TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (user_email, path));
    -- Dokumentarten je Hauptkategorie (docs/METADATA.md): Daten, Startliste in lib/doc-types.js.
    CREATE TABLE IF NOT EXISTS doc_types (category TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL, keep_years INTEGER, confidential_default INTEGER NOT NULL DEFAULT 0,
      period_kind TEXT NOT NULL DEFAULT 'none' CHECK (period_kind IN ('none', 'year', 'range', 'term')), sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (category, code));
    -- Bezüge eines Dokuments, mehrere je Dokument, nur feste Kennungen (lib/links.js).
    CREATE TABLE IF NOT EXISTS document_links (id INTEGER PRIMARY KEY AUTOINCREMENT, document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('unit', 'building', 'contract', 'contact', 'payment', 'tax_year')), ref TEXT NOT NULL CHECK (ref <> ''), label TEXT NOT NULL DEFAULT '', UNIQUE (document_id, kind, ref));
    CREATE INDEX IF NOT EXISTS idx_links_ref ON document_links(kind, ref);
    -- Vorlagen für Bezeichnung und Dateiname je Ebene (lib/name-templates.js); NULL = erben.
    CREATE TABLE IF NOT EXISTS name_templates (scope TEXT NOT NULL CHECK (scope IN ('default', 'category', 'doc_type')), key TEXT NOT NULL, title_tpl TEXT, file_tpl TEXT,
      updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (scope, key));
    -- Merker für einmalige Schritte (z. B. die Datenübernahme der ersten Version, lib/legacy-migrate.js).
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  // 21.12.2026: packages (an owners' meeting invitation with its statements); the property is a link now (document_links).
  // A database of the first version keeps the columns sub_cat, property, property_key, property_label, person, contract, creditor, payment_id (SQLite);
  // lib/legacy-migrate.js takes their content over once, after that they are neither read nor written. A new database does not get them.
  const hadOrigin = conn.prepare('PRAGMA table_info(documents)').all().some((c) => c.name === 'origin_key');
  const cols = new Set(conn.prepare('PRAGMA table_info(documents)').all().map((c) => c.name));
  for (const [c, def] of [['parent_id', 'INTEGER REFERENCES documents(id) ON DELETE SET NULL'], ['pages', "TEXT NOT NULL DEFAULT ''"], ['plan_name', "TEXT NOT NULL DEFAULT ''"],
    // docs/METADATA.md (21.12.2026)
    ['direction', "TEXT NOT NULL DEFAULT 'in'"], ['confidential', 'INTEGER NOT NULL DEFAULT 0'], ['period_from', 'TEXT'], ['period_to', 'TEXT'], ['tax_year', 'INTEGER'], ['tax_use', "TEXT NOT NULL DEFAULT ''"],
    ['keep_until', 'TEXT'], ['content_hash', "TEXT NOT NULL DEFAULT ''"], ['sender_contact', "TEXT NOT NULL DEFAULT ''"], ['subject', "TEXT NOT NULL DEFAULT ''"], ['title_manual', 'INTEGER NOT NULL DEFAULT 0'], ['file_name_manual', 'INTEGER NOT NULL DEFAULT 0'], ['hints', "TEXT NOT NULL DEFAULT '[]'"],
    ['finance_sent', 'INTEGER NOT NULL DEFAULT 0'], ['finance_tries', 'INTEGER NOT NULL DEFAULT 0'], ['plan_path', "TEXT NOT NULL DEFAULT ''"], ['plan_problem', "TEXT NOT NULL DEFAULT ''"],
    // mail channel (docs/METADATA.md): the Gmail message a document came with
    ['mail_url', "TEXT NOT NULL DEFAULT ''"], ['mail_subject', "TEXT NOT NULL DEFAULT ''"], ['mail_from', "TEXT NOT NULL DEFAULT ''"],
    ['mail_id', "TEXT NOT NULL DEFAULT ''"], ['mail_part', "TEXT NOT NULL DEFAULT ''"],
    ['mail_payment', "TEXT NOT NULL DEFAULT ''"], // the payment Zottel made of this mail attachment, kept for work done later
    ['mail_own_scan', 'INTEGER NOT NULL DEFAULT 0'], // mail.own_scan: from the person's scanner, its address and name are no sender
    // first 16 hex of the sha256 of the FILE a document was made from (also on its parts and package): the same file again is found even when the original row is gone
    ['origin_key', "TEXT NOT NULL DEFAULT ''"],
    // the fields and references a person set by hand (JSON), kept when the document is read again; NULL = a row from before, nothing is known
    ['manual', 'TEXT']]) {
    if (!cols.has(c)) conn.exec(`ALTER TABLE documents ADD COLUMN ${c} ${def}`);
  }
  if (!hadOrigin) conn.exec("UPDATE documents SET origin_key = substr(content_hash, 1, 16) WHERE content_hash <> ''"); // earlier documents: their own file
  conn.exec("CREATE INDEX IF NOT EXISTS idx_documents_origin ON documents(origin_key) WHERE origin_key <> ''");
  conn.exec('CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents(parent_id); CREATE INDEX IF NOT EXISTS idx_documents_hash ON documents(content_hash) WHERE content_hash <> \'\';');
  conn.exec('DROP INDEX IF EXISTS idx_documents_property');
  conn.exec("CREATE INDEX IF NOT EXISTS idx_documents_mail ON documents(mail_id) WHERE mail_id <> ''");
  require('./categories').seed(conn);
  require('./doc-types').seed(conn);
  require('./name-templates').seed(conn);
  require('./legacy-migrate').run(conn); // once; only then the categories of the first version go
  require('./categories').dropLegacy(conn);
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
