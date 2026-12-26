'use strict';
/**
 * Tables of the people in faces.db. person and face_person are what films read.
 * face_person.set_by 'person' is a choice of the admin and is never overwritten automatically.
 * A face that is analysed again gets a new row: a trigger keeps what was known about the old one in
 * face_lost, and restore() carries it over by position in the picture and fingerprint.
 */
const store = require('./store.js');
const { unit, dot, overlap } = require('./people-match.js');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS person (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, birth_year INTEGER, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS face_person (face INTEGER PRIMARY KEY, person INTEGER NOT NULL, set_by TEXT NOT NULL, score REAL);
CREATE INDEX IF NOT EXISTS face_person_person ON face_person(person);
CREATE TABLE IF NOT EXISTS face_reject (face INTEGER NOT NULL, person INTEGER NOT NULL, PRIMARY KEY (face, person));
CREATE TABLE IF NOT EXISTS face_state (face INTEGER PRIMARY KEY, grp INTEGER, suggest INTEGER, score REAL);
CREATE INDEX IF NOT EXISTS face_state_grp ON face_state(grp);
CREATE TABLE IF NOT EXISTS face_group (grp INTEGER PRIMARY KEY AUTOINCREMENT, skipped INTEGER NOT NULL DEFAULT 0, apple TEXT);
CREATE TABLE IF NOT EXISTS apple_face (face INTEGER PRIMARY KEY, cluster TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS apple_cluster (cluster TEXT PRIMARY KEY, person INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS face_torso (face INTEGER PRIMARY KEY, torso BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS face_lost (id INTEGER PRIMARY KEY, photo TEXT NOT NULL, box TEXT NOT NULL, fingerprint BLOB NOT NULL, person INTEGER, set_by TEXT, score REAL, rejects TEXT);
CREATE TABLE IF NOT EXISTS person_undo (id INTEGER PRIMARY KEY AUTOINCREMENT, rows TEXT NOT NULL, until INTEGER);
CREATE TABLE IF NOT EXISTS person_photo (photo TEXT NOT NULL, person INTEGER NOT NULL, PRIMARY KEY (photo, person));
CREATE TABLE IF NOT EXISTS person_merged (old INTEGER PRIMARY KEY, new INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS person_gone (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS face_gone BEFORE DELETE ON face BEGIN
  INSERT INTO face_lost(photo, box, fingerprint, person, set_by, score, rejects)
    SELECT OLD.photo, OLD.box, OLD.fingerprint, p.person, p.set_by, p.score, (SELECT group_concat(person) FROM face_reject WHERE face = OLD.id)
    FROM (SELECT 1) LEFT JOIN face_person p ON p.face = OLD.id
    WHERE p.face IS NOT NULL OR EXISTS (SELECT 1 FROM face_reject WHERE face = OLD.id);
  DELETE FROM face_person WHERE face = OLD.id;
  DELETE FROM face_reject WHERE face = OLD.id;
  DELETE FROM face_state WHERE face = OLD.id;
  DELETE FROM apple_face WHERE face = OLD.id;
  DELETE FROM face_torso WHERE face = OLD.id;
  INSERT INTO meta(key, value) VALUES('peopleGen', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1;
END;`;

const ready = new WeakSet();
function db() {
  const d = store.open();
  if (!ready.has(d)) {
    d.exec('PRAGMA secure_delete = ON'); // a deleted name is overwritten, not only unlinked
    d.exec(SCHEMA);
    // Which model made a fingerprint; only fingerprints of one model may ever be compared.
    if (!d.prepare('PRAGMA table_info(face)').all().some((c) => c.name === 'model')) d.exec("ALTER TABLE face ADD COLUMN model TEXT NOT NULL DEFAULT 'sface'");
    ready.add(d);
  }
  return d;
}
const statements = new WeakMap();
/** A prepared statement, made once per database: the grouping runs the same ones tens of thousands of times. */
function q(sql) {
  const d = db();
  if (!statements.has(d)) statements.set(d, new Map());
  const known = statements.get(d);
  if (!known.has(sql)) known.set(sql, d.prepare(sql));
  return known.get(sql);
}
const generation = () => Number(store.getMeta('peopleGen') || 0);
const changed = () => store.setMeta('peopleGen', generation() + 1);

function transaction(fn) {
  const d = db();
  d.exec('BEGIN');
  try { const out = fn(d); d.exec('COMMIT'); return out; } catch (e) { d.exec('ROLLBACK'); throw e; }
}

/** The face of the new analysis that stands where the old one stood and looks like it. */
function successor(d, photo, lost) {
  const box = JSON.parse(lost.box); const was = unit(lost.fingerprint);
  let best = null;
  for (const f of d.prepare('SELECT f.id, f.box, f.fingerprint FROM face f LEFT JOIN face_person p ON p.face = f.id WHERE f.photo = ? AND p.face IS NULL').all(photo)) {
    const same = dot(was, unit(f.fingerprint)); const place = overlap(box, JSON.parse(f.box));
    // A copy may be cropped, so a near-identical fingerprint alone is enough.
    if (!((place >= 0.3 && same >= 0.5) || (place >= 0.6 && same >= 0.3) || same >= 0.8)) continue;
    if (!best || same + place > best.value) best = { id: f.id, value: same + place };
  }
  return best;
}

/** Carries choices over to re-analysed faces. A picture that waits for its analysis is left for later. */
function restore(limit = 500) {
  const d = db();
  const rows = d.prepare(`SELECT l.*, p.status, p.twin_of FROM face_lost l LEFT JOIN photo p ON p.path = l.photo WHERE COALESCE(p.status, '') <> 'pending' LIMIT ?`).all(limit);
  if (!rows.length) return 0;
  let carried = 0;
  transaction(() => {
    for (const lost of rows) {
      const target = lost.status === 'duplicate' && lost.twin_of ? lost.twin_of : lost.photo;
      const next = successor(d, target, lost);
      if (next) {
        if (lost.person && d.prepare('SELECT 1 FROM person WHERE id = ?').get(lost.person)) d.prepare('INSERT OR IGNORE INTO face_person(face, person, set_by, score) VALUES(?, ?, ?, ?)').run(next.id, lost.person, lost.set_by, lost.score);
        for (const person of String(lost.rejects || '').split(',').filter(Boolean)) d.prepare('INSERT OR IGNORE INTO face_reject(face, person) VALUES(?, ?)').run(next.id, Number(person));
        d.prepare('DELETE FROM face_state WHERE face = ?').run(next.id);
        carried++;
      } else if (lost.person) {
        // The face is not found again: the person stays known to be on this picture, so "nicht zeigen" still holds.
        d.prepare('INSERT OR IGNORE INTO person_photo(photo, person) VALUES(?, ?)').run(lost.photo, lost.person);
      }
      d.prepare('DELETE FROM face_lost WHERE id = ?').run(lost.id);
    }
    changed();
  });
  return carried;
}

/** Faces the automatic or Apple gave to `person` on pictures where `faces` are about to become that person. */
function twins(person, faces) {
  const photo = q('SELECT photo FROM face WHERE id = ?');
  const other = q("SELECT fp.face id FROM face_person fp JOIN face f ON f.id = fp.face WHERE f.photo = ? AND fp.person = ? AND fp.set_by <> 'person'");
  const chosen = new Set(faces);
  return faces.flatMap((id) => other.all(photo.get(id)?.photo ?? '', person).map((r) => r.id)).filter((id) => !chosen.has(id));
}
/** One person is on a picture once: what a person chose wins over what was concluded. */
function dedupe(person) {
  const rows = db().prepare(`SELECT fp.face id FROM face_person fp JOIN face f ON f.id = fp.face WHERE fp.person = ? AND fp.set_by <> 'person'
    AND f.photo IN (SELECT g.photo FROM face_person x JOIN face g ON g.id = x.face WHERE x.person = ? AND x.set_by = 'person')`).all(person, person);
  for (const { id } of rows) {
    q('DELETE FROM face_person WHERE face = ?').run(id);
    q('INSERT INTO face_state(face, grp) VALUES(?, NULL) ON CONFLICT(face) DO UPDATE SET grp = NULL, suggest = NULL, score = NULL').run(id);
  }
}

/** The upper body of each face of a fresh analysis (worker/torso.py), in the order the faces were stored. */
function saveTorsos(photo, faces) {
  if (!faces?.some((f) => f.torso)) return;
  const d = db();
  const rows = d.prepare('SELECT id, box FROM face WHERE photo = ?').all(photo);
  const put = d.prepare('INSERT OR REPLACE INTO face_torso(face, torso) VALUES(?, ?)');
  for (const f of faces) {
    const row = f.torso && rows.find((r) => r.box === JSON.stringify(f.box));
    if (row) put.run(row.id, Buffer.from(f.torso, 'base64'));
  }
}

module.exports = { db, q, transaction, restore, twins, dedupe, generation, changed, saveTorsos };
