'use strict';
/**
 * The people part of the night run: new faces are assigned to a named person, asked about, or put into an
 * unnamed group. Pure computing, no Synology. Works in slices of a few dozen milliseconds with a pause after
 * each, so the process never blocks.
 */
const { db, q, transaction, restore, changed, generation } = require('./people-db.js');
const { load, faceOf, pause, FACE_SQL } = require('./people-load.js');
const { judge, rejudge } = require('./people-judge.js');
const { expire } = require('./people-undo.js');
const store = require('./store.js');

const SLICE_MS = 40; const STEP_MS = 1500; const PER_STEP = 6000; const EVERY = 8;

// Oldest first, so that a child's groups and examples grow along the years. Only ids: the faces come one by one.
const NEW_SQL = `SELECT f.id FROM face f JOIN photo p ON p.path = f.photo LEFT JOIN album a ON a.path = p.album
  LEFT JOIN face_state s ON s.face = f.id LEFT JOIN face_person fp ON fp.face = f.id
  WHERE s.face IS NULL AND fp.face IS NULL ORDER BY COALESCE(p.taken, a.sort), f.id LIMIT ?`;
const waiting = () => db().prepare('SELECT COUNT(*) n FROM face f WHERE NOT EXISTS (SELECT 1 FROM face_state s WHERE s.face = f.id) AND NOT EXISTS (SELECT 1 FROM face_person p WHERE p.face = f.id)').get().n;

function place(model, face) {
  const found = judge(model, face);
  let grp = null;
  if (!found.assigned && face.good) {
    grp = model.groups.find(face)?.id ?? Number(q('INSERT INTO face_group(skipped) VALUES(0)').run().lastInsertRowid);
    model.groups.add(grp, face);
  }
  q('INSERT OR REPLACE INTO face_state(face, grp, suggest, score) VALUES(?, ?, ?, ?)').run(face.id, grp, found.suggest ?? null, found.score ?? null);
}

/** Groups of the same time that look alike become one. Only groups with a few faces; guests stay as they are. */
async function consolidate(model) {
  const list = [...model.groups.map.values()].filter((g) => g.size >= 2).sort((a, b) => b.size - a.size);
  let merged = 0; let since = Date.now();
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]; const b = list[j];
      if (a.gone || b.gone || (a.apple && b.apple) || !model.groups.alike(a, b)) continue;
      const [keep, drop] = b.apple ? [b, a] : [a, b];
      model.groups.absorb(keep, drop); drop.gone = true; merged++;
      transaction((d) => { d.prepare('UPDATE face_state SET grp = ? WHERE grp = ?').run(keep.id, drop.id); d.prepare('DELETE FROM face_group WHERE grp = ?').run(drop.id); });
    }
    if (Date.now() - since >= SLICE_MS) {
      await pause(); since = Date.now();
      if (model.gen !== generation()) return merged; // someone chose something meanwhile
    }
  }
  return merged;
}

/** One step: new faces within the time budget. Returns counts only, or null if there is nothing to do. */
async function peopleStep(budget = STEP_MS) {
  expire();
  const carried = restore();
  const apple = await require('./people-apple.js').appleStep().catch((e) => { console.error(`[people] ${e.message}`); return null; });
  if (apple) { await rejudge(); sweep(); return apple; }
  // A judgement that was interrupted is finished first.
  if (store.getMeta('peopleReview') === '1') { const found = await rejudge(); sweep(); return { people: found }; }
  const until = Date.now() + budget;
  let model = await load(); let done = 0;
  const rows = db().prepare(NEW_SQL).all(PER_STEP);
  await pause();
  let at = 0;
  while (at < rows.length && Date.now() < until) {
    const since = Date.now();
    transaction(() => {
      while (at < rows.length && Date.now() - since < SLICE_MS) {
        const row = q(`${FACE_SQL} WHERE f.id = ?`).get(rows[at++].id);
        if (row) { place(model, faceOf(row)); done++; }
      }
    });
    await pause();
    if (model.gen !== generation()) model = await load();
  }
  if (done) { store.setMeta('peopleTidy', '1'); return { people: done }; }
  if (store.getMeta('peopleTidy') === '1' && !waiting()) {
    store.setMeta('peopleTidy', '0');
    return { peopleMerged: await consolidate(model) };
  }
  return carried ? { peopleCarried: carried } : null;
}

/** Groups lose what was assigned; the in-memory model is rebuilt on next use. */
function sweep() {
  db().exec(`UPDATE face_state SET grp = NULL, suggest = NULL, score = NULL WHERE face IN (SELECT face FROM face_person);
    DELETE FROM face_group WHERE apple IS NULL AND grp NOT IN (SELECT grp FROM face_state WHERE grp IS NOT NULL)`);
  changed();
}

let calls = 0;
/** The night run: the index as before, every few steps and whenever it has nothing left the people take a turn. */
async function step(base = require('./topic-run.js').step) {
  if (++calls % EVERY === 0) { const out = await peopleStep(); if (out) return out; }
  const out = await base();
  if (out.done) return (await peopleStep()) || out;
  return out;
}

module.exports = { step, peopleStep, consolidate, sweep, waiting };
