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

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, user_email TEXT NOT NULL, title TEXT NOT NULL DEFAULT 'Neues Gespräch',
      mode TEXT NOT NULL DEFAULT 'do', summary TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chats_user_updated ON chats(user_email, updated_at DESC);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', tool_calls TEXT, tool_call_id TEXT, tool_name TEXT,
      compacted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, compacted, id);
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      tool TEXT NOT NULL, args TEXT NOT NULL, tool_call_id TEXT NOT NULL, status TEXT NOT NULL, result TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cards_chat_status ON cards(chat_id, status);
    CREATE TABLE IF NOT EXISTS steps (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, position INTEGER NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chat_id, position)
    );
    CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY AUTOINCREMENT, user_email TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_email, id);
    CREATE TABLE IF NOT EXISTS trusted_tools (user_email TEXT NOT NULL, tool TEXT NOT NULL, PRIMARY KEY (user_email, tool));
    CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY, user_email TEXT NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL, time TEXT NOT NULL, days TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, next_run TEXT, last_run TEXT, chat_id TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_routines_due ON routines(active, next_run);
    CREATE INDEX IF NOT EXISTS idx_routines_user ON routines(user_email);
    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_email TEXT NOT NULL, area TEXT NOT NULL DEFAULT 'general', text TEXT NOT NULL,
      status TEXT NOT NULL, signals INTEGER NOT NULL DEFAULT 1, contradictions INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lessons_user_status ON lessons(user_email, status, signals DESC);
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, name TEXT NOT NULL, text TEXT NOT NULL,
      message_id INTEGER, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_uploads_chat ON uploads(chat_id, message_id);
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, ended_at TEXT NOT NULL, ms INTEGER NOT NULL, rounds INTEGER NOT NULL,
      outcome TEXT NOT NULL, tools INTEGER NOT NULL, failed INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runs_ended ON runs(ended_at);
    CREATE TABLE IF NOT EXISTS watchers (user_email TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS card_files (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_card_files_card ON card_files(card_id);
    CREATE TABLE IF NOT EXISTS queries (id INTEGER PRIMARY KEY AUTOINCREMENT, user_email TEXT NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, last_used TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_queries_user ON queries(user_email);
    CREATE TABLE IF NOT EXISTS profiles (user_email TEXT PRIMARY KEY, setup_chat_id TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invoice_watch (user_email TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user', folder_id TEXT, folder_name TEXT, done_id TEXT, skip_id TEXT, last_run TEXT, last_result TEXT);
    CREATE TABLE IF NOT EXISTS invoice_seen (user_email TEXT NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL, outcome TEXT NOT NULL, payment_id INTEGER, tries INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL, PRIMARY KEY (user_email, source, ref));
    CREATE TABLE IF NOT EXISTS mail_docs (user_email TEXT NOT NULL, id TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', sender TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, asked INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, next_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_email, id));
    CREATE INDEX IF NOT EXISTS idx_mail_docs_due ON mail_docs(next_at);
  `);
  // Columns added after the first release; ALTER TABLE has no IF NOT EXISTS.
  const has = (table, column) => conn.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has('invoice_watch', 'photos_id')) conn.exec('ALTER TABLE invoice_watch ADD COLUMN photos_id TEXT');
  if (!has('invoice_watch', 'docs_run')) conn.exec('ALTER TABLE invoice_watch ADD COLUMN docs_run TEXT');
  if (!has('invoice_watch', 'docs_problem')) conn.exec('ALTER TABLE invoice_watch ADD COLUMN docs_problem TEXT');
  if (!has('invoice_watch', 'always_from')) conn.exec('ALTER TABLE invoice_watch ADD COLUMN always_from TEXT');
  if (!has('invoice_watch', 'docs_ok')) conn.exec('ALTER TABLE invoice_watch ADD COLUMN docs_ok TEXT');
  if (!has('chats', 'kind')) conn.exec("ALTER TABLE chats ADD COLUMN kind TEXT NOT NULL DEFAULT 'chat'");
  if (!has('chats', 'unread')) conn.exec('ALTER TABLE chats ADD COLUMN unread INTEGER NOT NULL DEFAULT 0');
  if (!has('cards', 'hint')) conn.exec('ALTER TABLE cards ADD COLUMN hint TEXT');
  if (!has('chats', 'pinned')) conn.exec('ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  // Photos are kept for 7 days, so they can become a PDF.
  if (!has('uploads', 'data')) conn.exec('ALTER TABLE uploads ADD COLUMN data BLOB');
  if (!has('messages', 'hidden')) conn.exec('ALTER TABLE messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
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
