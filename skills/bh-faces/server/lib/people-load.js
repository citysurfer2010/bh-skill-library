'use strict';
/**
 * What the grouping needs in memory: fingerprints with their day, the examples of every named person and the
 * unnamed groups. Loaded in pages with a pause in between, so nothing else in the process waits long.
 */
const { db, generation } = require('./people-db.js');
const { unit, unitBytes, good } = require('./people-match.js');
const { Groups } = require('./people-groups.js');

const PAGE = 1000; const PER_HALF_YEAR = 12;
const RANK = { person: 0, apple: 1, auto: 2 };
const pause = () => new Promise((r) => setImmediate(r));

/** Days since 1970 from the capture time, else from the month of a dated album. */
function dayOf(taken, sort) {
  const m = /^(\d{4}):(\d\d):(\d\d)/.exec(taken || '') || /^((?:19|20)\d\d)(\d\d)()/.exec(sort || '');
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), (Number(m[2]) || 7) - 1, Number(m[3]) || 15);
  return Number.isFinite(t) ? Math.floor(t / 86_400_000) : null;
}

const FACE_SQL = `SELECT f.id, f.photo, f.box, f.score, f.sharpness, f.fingerprint, p.taken, p.lat, p.lon, a.sort, t.torso FROM face f
  JOIN photo p ON p.path = f.photo LEFT JOIN album a ON a.path = p.album LEFT JOIN face_torso t ON t.face = f.id`;
function faceOf(row) {
  const box = JSON.parse(row.box);
  // Only a real capture time says which faces belong to one day; a dated folder does not.
  const face = { id: row.id, photo: row.photo, day: dayOf(row.taken, row.sort), exact: !!row.taken, lat: row.lat, lon: row.lon, torso: unitBytes(row.torso), vec: unit(row.fingerprint), score: row.score, sharpness: row.sharpness, w: box[2], h: box[3] };
  face.good = good(face);
  return face;
}

/** At most a dozen examples per person and half year; what the admin confirmed goes first. */
function addExample(person, face) {
  const half = face.day === null ? 'none' : Math.floor(face.day / 183);
  const n = person.buckets.get(half) || 0;
  if (n >= PER_HALF_YEAR || !face.good) return false;
  person.buckets.set(half, n + 1); person.examples.push(face);
  return true;
}

let cache = null;
/** `confirmed`: without what the automatic assigned, as the start for judging it again. */
async function load({ confirmed = false } = {}) {
  const gen = generation();
  if (!confirmed && cache && cache.gen === gen && cache.db === db()) return cache;
  const d = db();
  const only = confirmed ? "AND fp.set_by <> 'auto'" : '';
  const persons = new Map(d.prepare('SELECT id, birth_year birth FROM person').all().map((p) => [p.id, { ...p, examples: [], buckets: new Map() }]));
  const model = { gen, db: d, persons, groups: new Groups(), onPhoto: new Map(), days: new Map() };
  const named = d.prepare(`SELECT x.*, fp.person, fp.set_by setBy FROM face_person fp JOIN (${FACE_SQL}) x ON x.id = fp.face
    WHERE fp.face > ? AND (fp.set_by <> 'auto' OR fp.score >= 0.6) ${only} ORDER BY fp.face LIMIT ?`);
  const examples = [];
  for (let after = 0; ;) {
    const rows = named.all(after, PAGE);
    for (const r of rows) {
      const face = faceOf(r);
      examples.push({ face, person: r.person, rank: RANK[r.setBy] });
      seen(model, face, r.person);
    }
    await pause();
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1].id;
  }
  // What the admin confirmed goes first, then Apple's, then the sharpest.
  examples.sort((a, b) => a.rank - b.rank || b.face.sharpness - a.face.sharpness);
  for (const e of examples) if (persons.has(e.person)) addExample(persons.get(e.person), e.face);
  const onPhoto = d.prepare('SELECT fp.face, f.photo, fp.person FROM face_person fp JOIN face f ON f.id = fp.face WHERE fp.face > ? ' + only + ' ORDER BY fp.face LIMIT ?');
  for (let after = 0; ;) {
    await pause();
    const rows = onPhoto.all(after, PAGE * 4);
    for (const r of rows) mark(model, r.photo, r.person);
    if (rows.length < PAGE * 4) break;
    after = rows[rows.length - 1].face;
  }
  const grouped = d.prepare(`SELECT x.*, s.grp FROM (${FACE_SQL}) x JOIN face_state s ON s.face = x.id
    LEFT JOIN face_person fp ON fp.face = x.id WHERE s.grp IS NOT NULL AND fp.face IS NULL AND x.id > ? ORDER BY x.id LIMIT ?`);
  for (let after = 0; ;) {
    await pause();
    const rows = grouped.all(after, PAGE);
    for (const r of rows) model.groups.add(r.grp, faceOf(r));
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1].id;
  }
  for (const r of d.prepare('SELECT grp FROM face_group WHERE apple IS NOT NULL').all()) { const g = model.groups.map.get(r.grp); if (g) g.apple = true; }
  if (!confirmed) cache = model;
  return model;
}
function mark(model, photo, person) {
  if (!model.onPhoto.has(photo)) model.onPhoto.set(photo, new Set());
  model.onPhoto.get(photo).add(person);
}
/** Who was recognised on which day, for the questions of that day. */
function seen(model, face, person) {
  if (!face.exact) return;
  if (!model.days.has(face.day)) model.days.set(face.day, new Map());
  const day = model.days.get(face.day);
  if (!day.has(person)) day.set(person, []);
  if (day.get(person).length < 30) day.get(person).push(face);
}
module.exports = { load, faceOf, addExample, mark, seen, dayOf, pause, FACE_SQL };
