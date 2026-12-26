'use strict';
/**
 * Taking choices back. Before a choice the rows it touches are kept; whatever the automatic concluded from it is
 * judged again anyway (people-judge.js). The entry of a deletion holds the name and therefore expires.
 */
const { db, q } = require('./people-db.js');

const KEEP = 20; const DELETED_MS = 24 * 3600_000;

/** What the rows of these faces look like now. */
const snapshot = (faces) => [...new Set(faces)].map((id) => ({
  id, person: q('SELECT person, set_by, score FROM face_person WHERE face = ?').get(id) || null,
  state: q('SELECT grp, suggest, score FROM face_state WHERE face = ?').get(id) || null,
  rejects: q('SELECT person FROM face_reject WHERE face = ?').all(id).map((r) => r.person),
}));

function remember(entry, lasts = null) {
  const id = Number(db().prepare('INSERT INTO person_undo(rows, until) VALUES(?, ?)').run(JSON.stringify(entry), lasts && Date.now() + lasts).lastInsertRowid);
  db().prepare('DELETE FROM person_undo WHERE id <= ?').run(id - KEEP);
  return id;
}

const names = (entry, person) => entry.persons.some((p) => p.id === person) || entry.merged === person
  || entry.faces.some((f) => f.person?.person === person || f.state?.suggest === person || f.rejects.includes(person));

/** Removes every trace of a deleted person from older entries. */
function forgetPerson(person) {
  for (const row of db().prepare('SELECT id, rows FROM person_undo').all()) {
    if (names(JSON.parse(row.rows), person)) db().prepare('DELETE FROM person_undo WHERE id = ?').run(row.id);
  }
}

/** Overwrites what was deleted in the write-ahead log as well. */
const scrub = () => db().exec('PRAGMA wal_checkpoint(TRUNCATE)');
function expire(now = Date.now()) {
  const gone = db().prepare('DELETE FROM person_undo WHERE until IS NOT NULL AND until <= ?').run(now).changes;
  if (gone) scrub();
  return Number(gone);
}

function takeBack(undo) {
  const d = db();
  const row = d.prepare('SELECT rows FROM person_undo WHERE id = ? AND (until IS NULL OR until > ?)').get(Number(undo), Date.now());
  if (!row) throw new Error('Das lässt sich nicht mehr zurücknehmen');
  const { faces, persons, group, clusters = [], merged, locks = [], deleted } = JSON.parse(row.rows);
  for (const { cluster, person } of clusters) {
    if (person === null) d.prepare('DELETE FROM apple_cluster WHERE cluster = ?').run(cluster);
    else d.prepare('INSERT OR REPLACE INTO apple_cluster(cluster, person) VALUES(?, ?)').run(cluster, person);
  }
  for (const { id, row: old } of persons) {
    if (!old) {
      for (const table of ['face_person', 'face_reject', 'person_photo']) d.prepare(`DELETE FROM ${table} WHERE person = ?`).run(id);
      d.prepare('UPDATE face_state SET suggest = NULL WHERE suggest = ?').run(id);
      d.prepare('DELETE FROM person WHERE id = ?').run(id);
    } else {
      d.prepare(`INSERT INTO person(id, name, birth_year, hidden, created_at) VALUES(?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, birth_year = excluded.birth_year, hidden = excluded.hidden`).run(old.id, old.name, old.birth_year, old.hidden, old.created_at);
    }
  }
  if (merged) d.prepare('DELETE FROM person_merged WHERE old = ?').run(merged);
  if (deleted) d.prepare('DELETE FROM person_gone WHERE id = ?').run(deleted);
  for (const { photo, person } of locks) d.prepare('INSERT OR IGNORE INTO person_photo(photo, person) VALUES(?, ?)').run(photo, person);
  for (const f of faces) {
    if (!d.prepare('SELECT 1 FROM face WHERE id = ?').get(f.id)) continue;
    for (const table of ['face_person', 'face_state', 'face_reject']) d.prepare(`DELETE FROM ${table} WHERE face = ?`).run(f.id);
    if (f.person && d.prepare('SELECT 1 FROM person WHERE id = ?').get(f.person.person)) d.prepare('INSERT INTO face_person(face, person, set_by, score) VALUES(?, ?, ?, ?)').run(f.id, f.person.person, f.person.set_by, f.person.score);
    if (f.state) {
      d.prepare('INSERT INTO face_state(face, grp, suggest, score) VALUES(?, ?, ?, ?)').run(f.id, f.state.grp, f.state.suggest, f.state.score);
      if (f.state.grp !== null) d.prepare('INSERT OR IGNORE INTO face_group(grp) VALUES(?)').run(f.state.grp);
    }
    for (const person of f.rejects) d.prepare('INSERT INTO face_reject(face, person) VALUES(?, ?)').run(f.id, person);
  }
  if (group) d.prepare('UPDATE face_group SET skipped = ? WHERE grp = ?').run(group.skipped, group.grp);
  d.prepare('DELETE FROM person_undo WHERE id = ?').run(Number(undo));
  return { undone: true, again: true };
}

module.exports = { snapshot, remember, forgetPerson, scrub, expire, takeBack, DELETED_MS };
