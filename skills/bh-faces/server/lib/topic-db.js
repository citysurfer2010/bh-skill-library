'use strict';
/**
 * Tables of the topic classification in faces.db.
 * photo_topic is the contract with slideshows and films: topic 'private' | 'work' | 'paper' | 'unsure', set_by 'auto' | 'person'.
 * topic_view keeps what was seen (CLIP vector, so rules can change without loading a picture again) and, for
 * everything that is not private, a small preview for the review page. topic_undo keeps the last choices of a person.
 */
const crypto = require('crypto');
const store = require('./store.js');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS photo_topic (path TEXT PRIMARY KEY, topic TEXT, score REAL, set_by TEXT);
CREATE TABLE IF NOT EXISTS topic_view (path TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, vec BLOB, thumb BLOB, failed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS topic_undo (id INTEGER PRIMARY KEY AUTOINCREMENT, rows TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS photo_topic_topic ON photo_topic(topic);`;

const ready = new WeakSet();
function db() {
  const d = store.open();
  if (!ready.has(d)) { d.exec(SCHEMA); ready.add(d); }
  return d;
}

/** Stands for a picture on the review page, so no folder name ever leaves the gateway. */
const idOf = (path) => crypto.createHash('sha256').update(path).digest('hex').slice(0, 20);

/** A choice of a person is never overwritten automatically. */
function putAuto(path, topic, score) {
  db().prepare(`INSERT INTO photo_topic(path, topic, score, set_by) VALUES(?, ?, ?, 'auto')
    ON CONFLICT(path) DO UPDATE SET topic = excluded.topic, score = excluded.score WHERE photo_topic.set_by <> 'person'`).run(path, topic, Math.round(score * 1000) / 1000);
}

/** When a picture becomes the copy of another, what a person chose for it moves to the kept one. `d` is the open database. */
function passChoice(d, from, to) {
  if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'photo_topic'").get()) return;
  d.prepare(`INSERT INTO photo_topic(path, topic, score, set_by) SELECT ?, topic, score, set_by FROM photo_topic WHERE path = ? AND set_by = 'person'
    ON CONFLICT(path) DO UPDATE SET topic = excluded.topic, score = excluded.score, set_by = 'person' WHERE photo_topic.set_by <> 'person'`).run(to, from);
}

module.exports = { db, idOf, putAuto, passChoice };
