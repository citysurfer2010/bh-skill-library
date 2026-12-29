'use strict';
/** SQLite via node:sqlite. The schema is brought up to date at startup (lib/migrate.js). */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');
const { schema } = require('./model/schema-sql');
const { migrate } = require('./migrate');
const { MASTERS, COST_TYPES, DEGREE_DAYS } = require('./model/masters');

let db = null;

function seed(conn) {
  for (const [table, rows] of Object.entries(MASTERS)) {
    const cols = table === 'roles' ? '(key, label, scope) VALUES (?, ?, ?)' : '(key, label) VALUES (?, ?)';
    const put = conn.prepare(`INSERT OR IGNORE INTO ${table} ${cols}`);
    for (const row of rows) put.run(...row);
  }
  const put = conn.prepare('INSERT OR IGNORE INTO cost_types (key, label, betrkv_no, allocatable, heating) VALUES (?, ?, ?, ?, ?)');
  for (const row of COST_TYPES) put.run(...row);
  const degree = conn.prepare('INSERT OR IGNORE INTO degree_days (from_month, to_month, permille) VALUES (?, ?, ?)');
  for (const row of DEGREE_DAYS) degree.run(...row);
}

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA busy_timeout = 5000;');
  // a refused start leaves no half-open database behind
  try { migrate(db, schema()); seed(db); } catch (e) { closeDb(); throw e; }
  return db;
}

function closeDb() {
  if (db) db.close();
  db = null; probe = null; epoch += 1;
}

/** All or nothing; nested calls join the outer transaction. */
let depth = 0;
let epoch = 0;
function tx(fn) {
  const conn = getDb();
  if (depth) return fn();
  conn.exec('BEGIN IMMEDIATE'); depth += 1;
  try { const out = fn(); conn.exec('COMMIT'); return out; } catch (e) { conn.exec('ROLLBACK'); epoch += 1; throw e; } finally { depth -= 1; }
}

/** Rows as plain objects. */
const all = (sql, ...args) => getDb().prepare(sql).all(...args).map((r) => ({ ...r }));
const one = (sql, ...args) => { const r = getDb().prepare(sql).get(...args); return r ? { ...r } : null; };
const run = (sql, ...args) => getDb().prepare(sql).run(...args);
/** Changes with every write of this process, every rollback and every write of another one. */
let probe = null; // the two statements belong to one connection
function version() {
  const conn = getDb();
  if (probe?.conn !== conn) probe = { conn, own: conn.prepare('SELECT total_changes() AS n'), others: conn.prepare('PRAGMA data_version') };
  return `${epoch}:${probe.own.get().n}:${probe.others.get().data_version}`;
}
/** A reading function that computes each key once until something is written. The result is shared: callers never change it. */
function memo(fn, keyOf) {
  let at = null; let known = new Map();
  return (...args) => {
    const now = version();
    if (now !== at) { at = now; known = new Map(); }
    const key = keyOf(...args);
    if (!known.has(key)) known.set(key, fn(...args));
    return known.get(key);
  };
}
const nowIso = () => new Date().toISOString();

module.exports = { getDb, closeDb, tx, all, one, run, memo, nowIso, DB_PATH };
