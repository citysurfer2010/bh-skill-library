'use strict';
/** The face index. Lives only on this server, readable by the gateway alone. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS album (path TEXT PRIMARY KEY, name TEXT NOT NULL, sort TEXT NOT NULL, mtime INTEGER, scanned_mtime INTEGER);
CREATE TABLE IF NOT EXISTS photo (path TEXT PRIMARY KEY, album TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER, status TEXT NOT NULL DEFAULT 'pending', face_count INTEGER);
CREATE INDEX IF NOT EXISTS photo_status ON photo(status);
CREATE INDEX IF NOT EXISTS photo_size ON photo(size);
CREATE TABLE IF NOT EXISTS face (id INTEGER PRIMARY KEY, photo TEXT NOT NULL REFERENCES photo(path), box TEXT NOT NULL, score REAL, sharpness REAL, fingerprint BLOB NOT NULL, crop BLOB);
CREATE INDEX IF NOT EXISTS face_photo ON face(photo);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);`;

// Added later; older databases get them on open. Every photo and album knows its source, so owner and visibility can follow it.
const COLUMNS = {
  album: { source: "TEXT NOT NULL DEFAULT 'bilder'", skipped_live: 'INTEGER NOT NULL DEFAULT 0', skipped_video: 'INTEGER NOT NULL DEFAULT 0', skipped_other: 'INTEGER NOT NULL DEFAULT 0' },
  photo: { source: "TEXT NOT NULL DEFAULT 'bilder'", kind: 'TEXT', attempts: 'INTEGER NOT NULL DEFAULT 0' },
};
const SCHEMA_VERSION = 2;

let db = null;

function migrate(d) {
  for (const [table, cols] of Object.entries(COLUMNS)) {
    const have = new Set(d.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of Object.entries(cols)) if (!have.has(name)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
  d.exec('CREATE INDEX IF NOT EXISTS photo_source ON photo(source, status)');
  const version = Number(d.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value || 1);
  if (version >= SCHEMA_VERSION) return;
  d.exec('BEGIN');
  try {
    // Version 1 only knew JPEG. Every album is read again so PNG and HEIC join, and pictures given up on get another try.
    d.exec("UPDATE photo SET kind = 'jpeg' WHERE kind IS NULL");
    d.exec("UPDATE photo SET status = 'pending', attempts = 0 WHERE status = 'error'");
    d.exec('UPDATE album SET scanned_mtime = NULL');
    d.exec("DELETE FROM meta WHERE key = 'albumsAt'");
    d.prepare("INSERT INTO meta(key, value) VALUES('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(SCHEMA_VERSION));
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

function open() {
  if (db) return db;
  const file = process.env.BH_FACES_DB || path.join(process.env.BH_FAMILY_DIR, 'faces.db');
  db = new DatabaseSync(file);
  try { fs.chmodSync(file, 0o600); } catch { /* the directory already restricts access */ }
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}
const close = () => { if (db) db.close(); db = null; };

const getMeta = (key) => open().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const setMeta = (key, value) => open().prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));

function upsertAlbum(a) {
  open().prepare('INSERT INTO album(path, name, sort, mtime, source) VALUES(?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime').run(a.path, a.name, a.sort, a.mtime, a.source || 'bilder');
}
const nextAlbum = () => open().prepare('SELECT * FROM album WHERE scanned_mtime IS NULL OR scanned_mtime <> mtime ORDER BY sort DESC LIMIT 1').get() || null;
function markScanned(album, skipped = {}) {
  open().prepare('UPDATE album SET scanned_mtime = ?, skipped_live = ?, skipped_video = ?, skipped_other = ? WHERE path = ?')
    .run(album.mtime, skipped.live || 0, skipped.video || 0, skipped.other || 0, album.path);
}

/** A copy with the same byte size and the same format elsewhere is recorded but not analysed twice. */
function addPhoto(album, f, kind) {
  const d = open();
  if (d.prepare('SELECT 1 FROM photo WHERE path = ?').get(f.path)) return false;
  const twin = d.prepare("SELECT 1 FROM photo WHERE size = ? AND kind = ? AND status <> 'duplicate' LIMIT 1").get(f.additional.size, kind);
  d.prepare('INSERT INTO photo(path, album, size, mtime, status, source, kind) VALUES(?, ?, ?, ?, ?, ?, ?)')
    .run(f.path, album.path, f.additional.size, f.additional.time?.mtime || null, twin ? 'duplicate' : 'pending', album.source || 'bilder', kind);
  return !twin;
}
const nextPending = () => open().prepare("SELECT p.* FROM photo p JOIN album a ON a.path = p.album WHERE p.status = 'pending' ORDER BY a.sort DESC, p.path LIMIT 1").get() || null;
const markPhoto = (p, status, count = null) => open().prepare('UPDATE photo SET status = ?, face_count = ? WHERE path = ?').run(status, count, p);
/** Counts a failed analysis and returns how many there have been. */
function addAttempt(p) {
  open().prepare('UPDATE photo SET attempts = attempts + 1 WHERE path = ?').run(p);
  return open().prepare('SELECT attempts FROM photo WHERE path = ?').get(p)?.attempts || 0;
}

function saveFaces(photoPath, faces) {
  const d = open();
  const insert = d.prepare('INSERT INTO face(photo, box, score, sharpness, fingerprint, crop) VALUES(?, ?, ?, ?, ?, ?)');
  d.exec('BEGIN');
  try {
    d.prepare('DELETE FROM face WHERE photo = ?').run(photoPath); // analysing a picture twice must not count its faces twice
    for (const f of faces) insert.run(photoPath, JSON.stringify(f.box), f.score, f.sharpness, Buffer.from(f.fingerprint, 'base64'), f.crop ? Buffer.from(f.crop, 'base64') : null);
    d.prepare("UPDATE photo SET status = 'done', face_count = ? WHERE path = ?").run(faces.length, photoPath);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

const emptyPhotos = () => ({ pending: 0, done: 0, duplicate: 0, error: 0 });

/** Numbers only: overall, per source, and what was left out on purpose (videos, live photo clips, other files). */
function counts() {
  const d = open(); const out = emptyPhotos(); const sources = {};
  const src = (s) => (sources[s] ||= { photos: emptyPhotos(), faces: 0, skipped: { live: 0, video: 0, other: 0 } });
  for (const r of d.prepare('SELECT source, status, COUNT(*) n FROM photo GROUP BY source, status').all()) { out[r.status] = (out[r.status] || 0) + r.n; src(r.source).photos[r.status] = r.n; }
  for (const r of d.prepare('SELECT p.source, COUNT(*) n FROM face f JOIN photo p ON p.path = f.photo GROUP BY p.source').all()) src(r.source).faces = r.n;
  const skipped = { live: 0, video: 0, other: 0 };
  for (const r of d.prepare('SELECT source, SUM(skipped_live) live, SUM(skipped_video) video, SUM(skipped_other) other FROM album GROUP BY source').all()) {
    src(r.source).skipped = { live: r.live || 0, video: r.video || 0, other: r.other || 0 };
    for (const k of Object.keys(skipped)) skipped[k] += r[k] || 0;
  }
  return { photos: out, faces: d.prepare('SELECT COUNT(*) n FROM face').get().n, albumsOpen: d.prepare('SELECT COUNT(*) n FROM album WHERE scanned_mtime IS NULL OR scanned_mtime <> mtime').get().n, albums: d.prepare('SELECT COUNT(*) n FROM album').get().n, skipped, sources };
}

module.exports = { open, close, getMeta, setMeta, upsertAlbum, nextAlbum, markScanned, addPhoto, nextPending, markPhoto, addAttempt, saveFaces, counts };
