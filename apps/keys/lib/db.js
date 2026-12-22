'use strict';
/** SQLite via node:sqlite (no native build step). Migrations run idempotently at startup. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');

let db = null;

function migrate(conn) {
  conn.exec(`
    -- One entry per portal login. User name, password and note exist only encrypted (secret_*, lib/vault.js). AUTOINCREMENT: an id is never used twice (AAD, log).
    CREATE TABLE IF NOT EXISTS portals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, origin TEXT NOT NULL,
      secret_username TEXT NOT NULL DEFAULT '', secret_password TEXT NOT NULL DEFAULT '', secret_note TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT '', valid_from TEXT NOT NULL DEFAULT '', valid_to TEXT NOT NULL DEFAULT '',
      origins TEXT NOT NULL DEFAULT '[]', pending_host TEXT NOT NULL DEFAULT '',
      auto INTEGER NOT NULL DEFAULT 0, bank INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_portals_owner ON portals(owner);
    CREATE TABLE IF NOT EXISTS portal_units (portal_id INTEGER NOT NULL REFERENCES portals(id) ON DELETE CASCADE,
      unit_key TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', PRIMARY KEY (portal_id, unit_key));
    -- A sign-in that is open, unclear or rejected, per account and password (keyed fingerprints): while a row has
    -- this pair, the password is not sent again. Written before the browser is asked, so a restart leaves it locked.
    CREATE TABLE IF NOT EXISTS login_locks (owner TEXT NOT NULL, origin TEXT NOT NULL, user_print TEXT NOT NULL, pw_print TEXT NOT NULL,
      code TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (owner, origin, user_print, pw_print));
    -- When a password was last sent for an account: at least 10 minutes between two.
    CREATE TABLE IF NOT EXISTS login_sent (owner TEXT NOT NULL, origin TEXT NOT NULL, user_print TEXT NOT NULL, at TEXT NOT NULL,
      PRIMARY KEY (owner, origin, user_print));
    -- Sign-ins with an approval that was not given, in a row (same account and password). Two lock the password.
    CREATE TABLE IF NOT EXISTS login_timeouts (owner TEXT NOT NULL, origin TEXT NOT NULL, user_print TEXT NOT NULL, pw_print TEXT NOT NULL,
      n INTEGER NOT NULL, PRIMARY KEY (owner, origin, user_print, pw_print));
    -- The owner's release of one sign-in of a bank entry (lib/releases.js).
    CREATE TABLE IF NOT EXISTS login_releases (portal_id INTEGER PRIMARY KEY REFERENCES portals(id) ON DELETE CASCADE, until TEXT NOT NULL);
    -- Usage log: stays when an entry is deleted, holds fixed codes and no secrets.
    CREATE TABLE IF NOT EXISTS usage_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, owner TEXT NOT NULL,
      portal_id INTEGER NOT NULL, portal_name TEXT NOT NULL, actor TEXT NOT NULL, purpose TEXT NOT NULL,
      action TEXT NOT NULL, result TEXT NOT NULL, code TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_usage_owner ON usage_log(owner, id);
  `);
  // "Bank (view only)", added later: off for every existing entry.
  if (!conn.prepare('PRAGMA table_info(portals)').all().some((c) => c.name === 'bank')) conn.exec('ALTER TABLE portals ADD COLUMN bank INTEGER NOT NULL DEFAULT 0');
}

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;');
  migrate(db);
  return db;
}

function closeDb() {
  if (db) db.close();
  db = null;
}

/** All or nothing (node:sqlite is synchronous, so no other request can get in between). */
function tx(fn) {
  const conn = getDb();
  conn.exec('BEGIN IMMEDIATE');
  try { const out = fn(conn); conn.exec('COMMIT'); return out; } catch (e) { conn.exec('ROLLBACK'); throw e; }
}

const nowIso = () => new Date().toISOString();

module.exports = { getDb, closeDb, tx, nowIso, DB_PATH };
