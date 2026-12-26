'use strict';
/**
 * Who a face is, as far as the automatic may say. Its assignments are never final: after every naming and every
 * correction all of them are judged again with what is known by then, so that a second child, an undo or a removal
 * also repairs what had been concluded before.
 */
const { db, q, transaction, generation } = require('./people-db.js');
const match = require('./people-match.js');
const { load, faceOf, addExample, mark, seen, pause, FACE_SQL } = require('./people-load.js');
const store = require('./store.js');

const SLICE_MS = 40; const BATCH = 200; const PASSES = 4; const RESTARTS = 3;

const rejected = (id) => q('SELECT person FROM face_reject WHERE face = ?').all(id).map((r) => r.person);
/** Who this face may not be: rejected, or already on the same picture. */
const excluded = (model, face) => new Set([...(model.onPhoto.get(face.photo) || []), ...rejected(face.id)]);

/** Decides one face against the named persons; returns { suggest, score } or { assigned }. */
function judge(model, face) {
  const best = match.bestPerson(face, model.persons.values(), excluded(model, face));
  const verdict = match.verdict(best, face, face.exact ? model.days.get(face.day) : null);
  if (verdict === 'auto') {
    q("INSERT OR IGNORE INTO face_person(face, person, set_by, score) VALUES(?, ?, 'auto', ?)").run(face.id, best.id, best.score);
    mark(model, face.photo, best.id);
    seen(model, face, best.id);
    if (best.score >= match.RULES.auto + 0.04) addExample(model.persons.get(best.id), face);
    return { assigned: best.id };
  }
  return verdict ? { suggest: best.id, score: best.score } : {};
}

// What the automatic assigned and what is open, oldest first, so that a child's examples grow along the years.
const REVIEW_SQL = `SELECT f.id FROM face f JOIN photo p ON p.path = f.photo LEFT JOIN album a ON a.path = p.album
  LEFT JOIN face_person fp ON fp.face = f.id LEFT JOIN face_state s ON s.face = f.id
  WHERE fp.set_by = 'auto' OR (fp.face IS NULL AND s.face IS NOT NULL) ORDER BY COALESCE(p.taken, a.sort), f.id`;

/** One face again. The old assignment goes and the new one comes in the same transaction. */
function again(model, hidden, id) {
  const row = q(`${FACE_SQL} WHERE f.id = ?`).get(id);
  if (!row) return false;
  const old = q('SELECT person, set_by, score FROM face_person WHERE face = ?').get(id);
  if (old && old.set_by !== 'auto') return false; // chosen meanwhile
  if (old) q('DELETE FROM face_person WHERE face = ?').run(id);
  const face = faceOf(row);
  const out = judge(model, face);
  if (out.assigned) return true;
  // "Nicht zeigen" errs on the side of hiding: a hidden person loses a face only to another certain one.
  if (old && hidden.has(old.person) && !rejected(id).includes(old.person)) {
    q("INSERT INTO face_person(face, person, set_by, score) VALUES(?, ?, 'auto', ?)").run(id, old.person, old.score);
    mark(model, face.photo, old.person);
    return false;
  }
  q(`INSERT INTO face_state(face, grp, suggest, score) VALUES(?, NULL, ?, ?)
    ON CONFLICT(face) DO UPDATE SET suggest = excluded.suggest, score = excluded.score`).run(id, out.suggest ?? null, out.score ?? null);
  return false;
}

/** Good faces that are nobody any more get an unnamed group again. */
function regroup(model, ids) {
  for (const id of ids) {
    const row = q(`SELECT x.* FROM (${FACE_SQL}) x JOIN face_state s ON s.face = x.id LEFT JOIN face_person fp ON fp.face = x.id
      WHERE x.id = ? AND s.grp IS NULL AND fp.face IS NULL`).get(id);
    const face = row && faceOf(row);
    if (!face?.good) continue;
    const grp = model.groups.find(face)?.id ?? Number(q('INSERT INTO face_group(skipped) VALUES(0)').run().lastInsertRowid);
    model.groups.add(grp, face);
    q('UPDATE face_state SET grp = ? WHERE face = ?').run(grp, id);
  }
}

/** Runs `work(id)` over the ids in short transactions; false if something else changed the data meanwhile. */
async function sliced(ids, current, work) {
  let at = 0;
  while (at < ids.length) {
    if (!current()) return false;
    const since = Date.now();
    transaction(() => { while (at < ids.length && Date.now() - since < SLICE_MS) work(ids[at++]); });
    await pause();
  }
  return true;
}

const autos = () => db().prepare("SELECT COUNT(*) n FROM face_person WHERE set_by = 'auto'").get().n;
let turn = 0;
/**
 * Judges everything the automatic may decide, from what a person or Apple Photos said. A newer call takes over;
 * until one has finished, the flag makes the night run do it. Returns how many faces more are assigned than before.
 */
async function rejudge() {
  const mine = ++turn; const before = autos();
  store.setMeta('peopleReview', '1');
  for (let attempt = 0; attempt < RESTARTS && mine === turn; attempt++) {
    const model = await load({ confirmed: true });
    const current = () => mine === turn && model.gen === generation();
    const hidden = new Set(db().prepare('SELECT id FROM person WHERE hidden = 1').all().map((r) => r.id));
    let ids = db().prepare(REVIEW_SQL).all().map((r) => r.id);
    await pause();
    let done = true;
    for (let pass = 0; pass < PASSES && ids.length; pass++) {
      let found = 0; const open = [];
      done = await sliced(ids, current, (id) => { if (again(model, hidden, id)) found++; else open.push(id); });
      if (!done || !found) break;
      ids = open;
    }
    if (done && await sliced(ids, current, (id) => regroup(model, [id]))) {
      store.setMeta('peopleReview', '0'); store.setMeta('peopleTidy', '1');
      break;
    }
  }
  return Math.max(0, autos() - before);
}

module.exports = { judge, rejudge };
