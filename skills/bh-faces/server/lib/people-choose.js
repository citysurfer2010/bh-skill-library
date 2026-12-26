'use strict';
/**
 * What the admin chooses. Every choice can be taken back (people-undo.js), and after every one that teaches or
 * corrects something the automatic judges again (people-judge.js).
 */
const { db, q, transaction, changed, dedupe, twins } = require('./people-db.js');
const run = require('./people-run.js');
const { rejudge } = require('./people-judge.js');
const { snapshot, remember, forgetPerson, scrub, expire, takeBack, DELETED_MS } = require('./people-undo.js');

const WAIT_MS = 1500;
const fail = (message) => { throw new Error(message); };
const ids = (list) => (Array.isArray(list) ? [...new Set(list.map(Number).filter(Number.isInteger))] : []);

const personRow = (id) => db().prepare('SELECT * FROM person WHERE id = ?').get(Number(id));
const known = (id) => personRow(id) || fail('Diese Person gibt es nicht');
const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || fail('Bitte einen Namen eingeben');
const byName = (name) => db().prepare('SELECT * FROM person').all().find((p) => p.name.toLocaleLowerCase('de') === name.toLocaleLowerCase('de'));
const facesWith = (id) => db().prepare('SELECT face id FROM face_person WHERE person = ? UNION SELECT face FROM face_reject WHERE person = ?').all(id, id).map((r) => r.id);
const yearOf = (v) => (v === undefined || v === null || v === '' ? null : Number.isInteger(Number(v)) && Number(v) >= 1900 && Number(v) <= new Date().getFullYear() ? Number(v) : fail('Das Geburtsjahr ist nicht gültig'));

const groupsOf = ({ group, groups }) => ids(groups ?? (group === undefined ? [] : [group]));
/** The faces a choice is about: whole unnamed groups and single faces. */
function facesOf(which) {
  const members = db().prepare('SELECT s.face id FROM face_state s LEFT JOIN face_person p ON p.face = s.face WHERE s.grp = ? AND p.face IS NULL');
  const list = [...new Set([...groupsOf(which).flatMap((g) => members.all(g).map((r) => r.id)), ...ids(which.faces)])];
  return list.length ? list : fail('Diese Gesichter gibt es nicht mehr, bitte neu laden');
}
/** The groups among them that Apple Photos knows, with their faces. */
const appleGroups = (which) => groupsOf(which).map((g) => ({ cluster: db().prepare('SELECT apple FROM face_group WHERE grp = ?').get(g)?.apple, faces: facesOf({ group: g }) })).filter((g) => g.cluster);

function assign(faces, person, setBy = 'person') {
  const set = q('INSERT INTO face_person(face, person, set_by) VALUES(?, ?, ?) ON CONFLICT(face) DO UPDATE SET person = excluded.person, set_by = excluded.set_by, score = NULL');
  const unreject = q('DELETE FROM face_reject WHERE face = ? AND person = ?');
  for (const id of faces) {
    if (!q('SELECT 1 FROM face WHERE id = ?').get(id)) continue;
    set.run(id, person, setBy); unreject.run(id, person);
  }
}
function reject(faces, person) {
  const add = q('INSERT OR IGNORE INTO face_reject(face, person) VALUES(?, ?)');
  for (const id of faces) {
    add.run(id, person);
    q('UPDATE face_state SET suggest = NULL, score = NULL WHERE face = ? AND suggest = ?').run(id, person);
  }
}

const ACTIONS = {
  /** Names a group or faces: an existing person, or a new name (the same name means the same person). */
  name({ person, name, birth_year: birth, ...which }) {
    const faces = facesOf(which);
    const same = person !== undefined ? known(person) : byName(cleanName(name));
    const id = same?.id ?? Number(db().prepare('INSERT INTO person(name, birth_year, created_at) VALUES(?, ?, ?)').run(cleanName(name), yearOf(birth), new Date().toISOString()).lastInsertRowid);
    const apple = appleGroups(which);
    const all = [...faces, ...apple.flatMap((g) => g.faces)];
    const undo = remember({ faces: snapshot([...all, ...twins(id, all)]), persons: [{ id, row: same || null }], clusters: apple.map((g) => ({ cluster: g.cluster, person: null })) });
    assign(faces, id);
    // A group that Photos knows is named once: its faces stay 'apple' and later exports follow the name.
    for (const g of apple) {
      assign(g.faces, id, 'apple');
      db().prepare('INSERT OR REPLACE INTO apple_cluster(cluster, person) VALUES(?, ?)').run(g.cluster, id);
    }
    dedupe(id);
    return { person: id, changed: faces.length, undo, again: true };
  },
  no({ person, ...which }) {
    const faces = facesOf(which); known(person);
    const undo = remember({ faces: snapshot(faces), persons: [] });
    reject(faces, Number(person));
    return { changed: faces.length, undo, again: true };
  },
  remove({ person, faces: list }) {
    known(person);
    const faces = facesOf({ faces: list }).filter((id) => db().prepare('SELECT 1 FROM face_person WHERE face = ? AND person = ?').get(id, Number(person)));
    if (!faces.length) fail('Diese Bilder gehören nicht zu der Person');
    const undo = remember({ faces: snapshot(faces), persons: [] });
    for (const id of faces) {
      db().prepare('DELETE FROM face_person WHERE face = ?').run(id);
      db().prepare('INSERT OR REPLACE INTO face_state(face, grp, suggest, score) VALUES(?, NULL, NULL, NULL)').run(id);
    }
    reject(faces, Number(person));
    return { changed: faces.length, undo, again: true };
  },
  skip({ group }) {
    const row = db().prepare('SELECT skipped FROM face_group WHERE grp = ?').get(Number(group)) || fail('Diese Gruppe gibt es nicht mehr, bitte neu laden');
    const size = db().prepare('SELECT COUNT(*) n FROM face_state WHERE grp = ?').get(Number(group)).n;
    const undo = remember({ faces: [], persons: [], group: { grp: Number(group), skipped: row.skipped } });
    db().prepare('UPDATE face_group SET skipped = ? WHERE grp = ?').run(size, Number(group));
    return { changed: 1, undo };
  },
  merge({ from, into }) {
    const source = known(from); const target = known(into);
    if (source.id === target.id) fail('Das ist dieselbe Person');
    const faces = facesWith(source.id);
    const own = db().prepare('SELECT face id FROM face_person WHERE person = ?').all(target.id).map((r) => r.id);
    const locks = db().prepare('SELECT photo, person FROM person_photo WHERE person = ?').all(source.id);
    const clusters = db().prepare('SELECT cluster, person FROM apple_cluster WHERE person = ?').all(source.id);
    const undo = remember({ faces: snapshot([...faces, ...own]), persons: [{ id: source.id, row: source }, { id: target.id, row: target }], clusters, locks, merged: source.id });
    for (const table of ['face_person', 'apple_cluster']) db().prepare(`UPDATE ${table} SET person = ? WHERE person = ?`).run(target.id, source.id);
    for (const table of ['face_reject', 'person_photo']) {
      db().prepare(`UPDATE OR IGNORE ${table} SET person = ? WHERE person = ?`).run(target.id, source.id);
      db().prepare(`DELETE FROM ${table} WHERE person = ?`).run(source.id);
    }
    db().prepare('UPDATE face_state SET suggest = ? WHERE suggest = ?').run(target.id, source.id);
    // "Nicht zeigen" of either one holds for both. Saved films find the person under the new number.
    if (source.hidden) db().prepare('UPDATE person SET hidden = 1 WHERE id = ?').run(target.id);
    db().prepare('INSERT OR REPLACE INTO person_merged(old, new) VALUES(?, ?)').run(source.id, target.id);
    db().prepare('DELETE FROM person WHERE id = ?').run(source.id);
    dedupe(target.id);
    return { person: target.id, changed: faces.length, undo, again: true };
  },
  rename({ person, name, birth_year: birth }) {
    const row = known(person);
    const next = name === undefined ? row.name : cleanName(name);
    if (byName(next) && byName(next).id !== row.id) fail('Diesen Namen gibt es schon. Dafür gibt es „Zusammenlegen“.');
    const year = birth === undefined ? row.birth_year : yearOf(birth);
    const undo = remember({ faces: [], persons: [{ id: row.id, row }] });
    db().prepare('UPDATE person SET name = ?, birth_year = ? WHERE id = ?').run(next, year, row.id);
    return { person: row.id, changed: 1, undo, again: year !== row.birth_year };
  },
  hide({ person, hidden }) {
    const row = known(person);
    const undo = remember({ faces: [], persons: [{ id: row.id, row }] });
    db().prepare('UPDATE person SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, row.id);
    return { person: row.id, changed: 1, undo };
  },
  delete({ person }) {
    const row = known(person);
    const faces = facesWith(row.id);
    const locks = db().prepare('SELECT photo, person FROM person_photo WHERE person = ?').all(row.id);
    const clusters = db().prepare('SELECT cluster, person FROM apple_cluster WHERE person = ?').all(row.id);
    const before = snapshot(faces);
    forgetPerson(row.id);
    const undo = remember({ faces: before, persons: [{ id: row.id, row }], clusters, locks, deleted: row.id }, DELETED_MS);
    // Freed faces are grouped anew, as if they had never been named.
    db().prepare('DELETE FROM face_state WHERE face IN (SELECT face FROM face_person WHERE person = ?)').run(row.id);
    for (const table of ['face_person', 'face_reject', 'person_photo']) db().prepare(`DELETE FROM ${table} WHERE person = ?`).run(row.id);
    db().prepare('DELETE FROM face_lost WHERE person = ?').run(row.id);
    // The group in Photos stays known as "not to be named again", so a name given there does not bring the person back.
    db().prepare('UPDATE apple_cluster SET person = 0 WHERE person = ?').run(row.id);
    db().prepare('UPDATE face_state SET suggest = NULL, score = NULL WHERE suggest = ?').run(row.id);
    db().prepare('DELETE FROM person_merged WHERE new = ? OR old = ?').run(row.id, row.id);
    db().prepare('INSERT OR IGNORE INTO person_gone(id) VALUES(?)').run(row.id);
    db().prepare('DELETE FROM person WHERE id = ?').run(row.id);
    return { changed: faces.length, undo, again: true };
  },
};

/**
 * Applies one choice. After one that teaches or corrects something, the automatic judges again; the answer waits a
 * moment for that and lets it finish on its own if it takes longer.
 */
async function choose({ action, ...args }, wait = WAIT_MS) {
  if (action !== 'undo' && !Object.hasOwn(ACTIONS, action)) fail('Diese Aktion gibt es nicht');
  expire();
  const { again, ...out } = transaction(() => (action === 'undo' ? takeBack(args.undo) : ACTIONS[action](args)));
  if (action !== 'skip' && action !== 'rename' && action !== 'hide') run.sweep(); else changed();
  if (action === 'delete') scrub();
  if (!again) return out;
  let timer;
  const work = rejudge().then((n) => { run.sweep(); return n; });
  work.catch((e) => console.error(`[people] ${e.message}`));
  const found = await Promise.race([work, new Promise((r) => { timer = setTimeout(() => r(null), wait); })]);
  clearTimeout(timer);
  return found === null ? { ...out, working: true } : { ...out, found };
}

module.exports = { choose, ACTIONS: [...Object.keys(ACTIONS), 'undo'] };
