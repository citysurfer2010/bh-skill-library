'use strict';
/** SQLite via node:sqlite (no native build step). Migrations run idempotently at startup. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');

let db = null;

function migrate(conn) {
  conn.exec(`
    -- Vorgangsarten: Zusatzfelder, Status (je genau eine Phase) und Vorlage für Schritte sind Daten.
    CREATE TABLE IF NOT EXISTS case_types (
      key TEXT PRIMARY KEY, label TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'folder', sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
      topic_label TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL DEFAULT '[]', statuses TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]',
      -- rules as data (lib/rules.js): type of new sub cases, title when none is given, required documents, automatic due date
      child_type TEXT NOT NULL DEFAULT '', title_template TEXT NOT NULL DEFAULT '', documents TEXT NOT NULL DEFAULT '[]',
      documents_status TEXT NOT NULL DEFAULT '', due_rule TEXT NOT NULL DEFAULT 'null',
      grp TEXT NOT NULL DEFAULT '', subtypes TEXT NOT NULL DEFAULT '[]', extra TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, type TEXT NOT NULL REFERENCES case_types(key),
      title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
      phase TEXT NOT NULL CHECK (phase IN ('open', 'in_progress', 'waiting', 'done', 'cancelled')),
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
      assignee_kind TEXT NOT NULL CHECK (assignee_kind IN ('me', 'agent', 'zottel', 'person', 'external')),
      assignee_ref TEXT NOT NULL DEFAULT '', assignee_label TEXT NOT NULL DEFAULT '', waiting_for TEXT NOT NULL DEFAULT '',
      due_on TEXT, remind_on TEXT, next_step TEXT NOT NULL DEFAULT '', parent_id INTEGER REFERENCES cases(id),
      topic TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL DEFAULT '{}', private INTEGER NOT NULL DEFAULT 0,
      external_key TEXT, subtype TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, updated_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      closed_at TEXT, close_reason TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_cases_parent ON cases(parent_id);
    CREATE INDEX IF NOT EXISTS idx_cases_phase ON cases(phase, due_on);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_external ON cases(created_by, external_key) WHERE external_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS case_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, ref TEXT NOT NULL CHECK (ref <> ''), label TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, UNIQUE (case_id, kind, ref)
    );
    CREATE INDEX IF NOT EXISTS idx_case_links_ref ON case_links(kind, ref);
    -- Unterlagen eines Vorgangs: abgehakt oder mit einem Dokument belegt.
    CREATE TABLE IF NOT EXISTS case_checks (
      case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE, item TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', PRIMARY KEY (case_id, item)
    );
    -- Kosten je Vorgang (lib/costs.js): Betrag brutto in Cent, Erstattung negativ.
    CREATE TABLE IF NOT EXISTS case_costs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE, description TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      invoice_no TEXT NOT NULL DEFAULT '', invoice_on TEXT, issuer_ref TEXT NOT NULL DEFAULT '', issuer_label TEXT NOT NULL DEFAULT '', document_ref TEXT NOT NULL DEFAULT '',
      bearer TEXT NOT NULL DEFAULT '', paid_by TEXT NOT NULL DEFAULT '', paid_by_name TEXT NOT NULL DEFAULT '', paid_on TEXT, account TEXT NOT NULL DEFAULT '',
      tx_id INTEGER, tx_cents INTEGER, payment_id INTEGER, allocate TEXT NOT NULL DEFAULT 'open', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_costs_case ON case_costs(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_costs_tx ON case_costs(tx_id);
    -- Zahlung eines Vorgangs: der Auftrag liegt in BH Finanzen, hier nur wer was bestätigt hat (lib/payment.js).
    CREATE TABLE IF NOT EXISTS case_payments (
      case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE, finance_id INTEGER NOT NULL, payee_ref TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT 'other',
      cost_id INTEGER, confirmed TEXT NOT NULL DEFAULT '', confirmed_by TEXT NOT NULL DEFAULT '', paid_on TEXT, updated_at TEXT NOT NULL,
      PRIMARY KEY (case_id, finance_id)
    );
    -- Neue Antwort je Person (lib/mail.js): schon gesehene Nachrichten eines Vorgangs.
    CREATE TABLE IF NOT EXISTS case_mail (
      case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE, email TEXT NOT NULL, seen TEXT NOT NULL DEFAULT '[]', fresh INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL, PRIMARY KEY (case_id, email)
    );
    -- Zugeordnete E-Mails je Person (lib/mail-intake.js): linked, suggested, rejected, none (gehört zu keinem Vorgang).
    CREATE TABLE IF NOT EXISTS case_mail_items (
      email TEXT NOT NULL, message_id TEXT NOT NULL, thread_id TEXT NOT NULL DEFAULT '', case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
      state TEXT NOT NULL CHECK (state IN ('linked', 'suggested', 'rejected', 'none')), sender TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '', todo TEXT NOT NULL DEFAULT '', due_on TEXT, created_at TEXT NOT NULL, PRIMARY KEY (email, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_case_mail_items_case ON case_mail_items(case_id);
    -- Vorschläge aus neuen E-Mails und Dokumenten (lib/proposals.js): new = neuer Vorgang, link = Dokument zu diesem Vorgang.
    CREATE TABLE IF NOT EXISTS case_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('new', 'link')), state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'accepted', 'rejected')),
      case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE, type TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', next_step TEXT NOT NULL DEFAULT '',
      due_on TEXT, reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, decided_at TEXT
    );
    -- Geprüfte Dokumente aus BH DMS je Person (lib/doc-intake.js).
    CREATE TABLE IF NOT EXISTS case_doc_items (
      email TEXT NOT NULL, number TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', sender TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK (state IN ('linked', 'proposed', 'rejected', 'none')),
      case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE, proposal_id INTEGER REFERENCES case_proposals(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (email, number)
    );
    -- Aktionen (lib/tasks.js): mail = Entwurf im Gmail der anlegenden Person, link = Seite öffnen, todo = abhaken.
    CREATE TABLE IF NOT EXISTS case_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('mail', 'link', 'todo')),
      title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', due_on TEXT, url TEXT NOT NULL DEFAULT '', draft_id TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0,
      done_at TEXT, done_by TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_tasks_case ON case_tasks(case_id);
    -- Verlauf und Kommentare: nur anhängen. Gelöscht wird nur mit dem (leeren) Vorgang selbst.
    CREATE TABLE IF NOT EXISTS case_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      at TEXT NOT NULL, actor TEXT NOT NULL, via TEXT NOT NULL DEFAULT 'web', kind TEXT NOT NULL,
      field TEXT NOT NULL DEFAULT '', old_value TEXT NOT NULL DEFAULT '', new_value TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_events(case_id, id);
    CREATE TRIGGER IF NOT EXISTS case_events_immutable BEFORE UPDATE ON case_events BEGIN SELECT RAISE(ABORT, 'Der Verlauf ist unveränderlich'); END;
    -- Gelöschte private Vorgänge: der Verlauf anderer nennt sie weiterhin niemandem außer der anlegenden Person.
    CREATE TABLE IF NOT EXISTS deleted_private (number TEXT PRIMARY KEY, created_by TEXT NOT NULL);
    -- Wer die App schon benutzt hat: Auswahl „wer ist dran“ und Zuordnung der Werkzeug-Aufrufe (lib/people.js).
    CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, seen_at TEXT NOT NULL);
  `);
  // columns added after 26.12.1
  const add = (table, col, type) => { if (!conn.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); };
  add('case_types', 'grp', "TEXT NOT NULL DEFAULT ''");
  add('case_types', 'subtypes', "TEXT NOT NULL DEFAULT '[]'");
  add('case_types', 'extra', "TEXT NOT NULL DEFAULT '{}'");
  add('cases', 'subtype', "TEXT NOT NULL DEFAULT ''");
  add('people', 'mail_intake', 'INTEGER NOT NULL DEFAULT 0');
  add('case_mail_items', 'proposal_id', 'INTEGER');
  // not done, and why; skip_key names an action that was derived (lib/tasks.js)
  add('case_tasks', 'reason', "TEXT NOT NULL DEFAULT ''");
  add('case_tasks', 'skip_key', "TEXT NOT NULL DEFAULT ''");
  add('case_tasks', 'sent', 'INTEGER NOT NULL DEFAULT 0');
  // sent before the column was there: the history knows
  conn.exec("UPDATE case_tasks SET sent = 1 WHERE kind = 'mail' AND sent = 0 AND done_at IS NOT NULL AND EXISTS (SELECT 1 FROM case_events e WHERE e.case_id = case_tasks.case_id AND e.kind = 'task' AND e.new_value = 'Gesendet' AND e.text = case_tasks.title)");
  require('./type-seed').seed(conn);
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

module.exports = { getDb, closeDb, tx, nowIso, DB_PATH };
