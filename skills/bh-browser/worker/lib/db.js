'use strict';
/** Jobs and their state in SQLite in the data folder, so a restart loses nothing (running jobs count as cancelled). */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DAY = 24 * 3600_000;
const ACTIVE = "('queued','running','waiting_user')";

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'jobs.db'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, user TEXT NOT NULL, goal TEXT, steps TEXT NOT NULL, webhook TEXT, state TEXT NOT NULL, reason TEXT,
    step_index INTEGER NOT NULL DEFAULT 0, last_step TEXT, page TEXT, screenshot BLOB, error TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER)`);
  db.exec('CREATE INDEX IF NOT EXISTS jobs_user ON jobs (user, created_at)');
  // Used login orders: kept in the database, so a restart does not make one usable again.
  db.exec('CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
  const now = () => Date.now();
  const q = {
    insert: db.prepare("INSERT INTO jobs (id, user, goal, steps, webhook, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)"),
    get: db.prepare('SELECT * FROM jobs WHERE id = ? AND user = ?'),
    byId: db.prepare('SELECT * FROM jobs WHERE id = ?'),
    list: db.prepare('SELECT id, goal, state, reason, last_step, created_at, updated_at FROM jobs WHERE user = ? ORDER BY created_at DESC LIMIT 50'),
    queued: db.prepare("SELECT * FROM jobs WHERE state = 'queued' ORDER BY created_at LIMIT 1"),
    active: db.prepare(`SELECT count(*) AS n FROM jobs WHERE user = ? AND state IN ${ACTIVE}`),
    restart: db.prepare(`UPDATE jobs SET state = 'cancelled', reason = NULL, error = 'Der Dienst wurde neu gestartet, der Auftrag ist abgebrochen.', updated_at = ?, finished_at = ? WHERE state IN ('running','waiting_user')`),
    purge: db.prepare('DELETE FROM jobs WHERE finished_at IS NOT NULL AND finished_at < ?'),
  };
  const FIELDS = new Set(['goal', 'steps', 'state', 'reason', 'step_index', 'last_step', 'page', 'screenshot', 'error', 'finished_at']);
  const nonceAdd = db.prepare('INSERT OR IGNORE INTO nonces (nonce, expires) VALUES (?, ?)');
  const nonceDrop = db.prepare('DELETE FROM nonces WHERE expires < ?');
  let closed = false; // the queue may look once more while the service shuts down
  return {
    /** → true the first time only. */
    useNonce(nonce, expires) { nonceDrop.run(now()); return Number(nonceAdd.run(nonce, Math.ceil(expires)).changes) === 1; },
    create(id, user, goal, steps, webhook) { q.insert.run(id, user, goal || null, JSON.stringify(steps), webhook || null, now(), now()); },
    get: (user, id) => q.get.get(id, user) || null,
    byId: (id) => q.byId.get(id) || null,
    list: (user) => q.list.all(user),
    nextQueued: () => (closed ? null : q.queued.get() || null),
    activeCount: (user) => q.active.get(user).n,
    update(id, patch) {
      const keys = Object.keys(patch).filter((k) => FIELDS.has(k));
      if (!keys.length) return;
      db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => patch[k]), now(), id);
    },
    markRestart() { q.restart.run(now(), now()); },
    purgeOlderThan(days) { return Number(q.purge.run(now() - days * DAY).changes); },
    close() { closed = true; db.close(); },
  };
}

module.exports = { open };
