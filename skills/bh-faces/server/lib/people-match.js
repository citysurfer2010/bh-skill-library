'use strict';
/**
 * Pure rules of who looks like whom. Fingerprints are SFace vectors (cosine similarity; 0.363 is the model's
 * threshold for "same person"). Children change quickly, so a face is only compared with examples close in time.
 * The thresholds lean towards asking: siblings often reach 0.4.
 */
const RULES = {
  join: 0.52, // a face joins an unnamed group
  merge: 0.56, // two unnamed groups of the same time become one
  auto: 0.56, // assigned to a named person without asking
  autoWeak: 0.62, // the same for a small or blurred face
  margin: 0.1, // and this far ahead of the second best person
  autoLone: 0.66, // a child without a second named child of its age: a sibling would look much the same
  rivalYears: 5,
  ask: 0.38, // "Ist das X?"
  window: 730, // days: examples this close in time count for a person
  childWindow: 365, childAge: 12, loneAge: 14,
  groupWindow: 540, // days: a group only grows with faces this close to it
  sameDay: 0.5, // an open question becomes certain if a face of the same day and place is this alike
  clothes: 0.92, // or if the upper body is, which only says something within one day
  groupDay: 0.05, // and a group of the same day takes a face this much earlier
  placeKm: 1,
  minScore: 0.85, minSharpness: 25, minSize: 0.045, // what may start a group or serve as an example
};

/** A new Float32Array of length 1. */
function unit(blob) {
  const v = new Float32Array(Uint8Array.from(blob).buffer);
  let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

/** The upper body as stored by worker/torso.py, as a vector of length 1. */
function unitBytes(blob) {
  if (!blob) return null;
  const v = Float32Array.from(blob);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/** Without a place on either side the day alone counts. */
function samePlace(a, b) {
  if (a.lat == null || b.lat == null) return true;
  const x = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180); const y = b.lat - a.lat;
  return Math.hypot(x, y) * 111 <= RULES.placeKm;
}

/**
 * What the other faces of the same day and place say about an open question. `day` is Map(person -> faces).
 * Only for the best person, and not if someone else looks as fitting on that day (siblings dressed alike).
 */
function sameDaySure(best, face, day) {
  if (!day || !best.near || best.score - best.second < RULES.margin) return false;
  const alike = (list) => {
    let seen = 0; let worn = 0;
    for (const f of list) {
      if (!samePlace(face, f)) continue;
      seen = Math.max(seen, dot(face.vec, f.vec));
      if (face.torso && f.torso) worn = Math.max(worn, dot(face.torso, f.torso));
    }
    return { seen, worn };
  };
  const mine = alike(day.get(best.id) || []);
  const bySight = mine.seen >= RULES.sameDay; const byDress = mine.worn >= RULES.clothes;
  if (!bySight && !byDress) return false;
  for (const [id, list] of day) {
    if (id === best.id) continue;
    const other = alike(list);
    if ((bySight && other.seen > mine.seen - RULES.margin) || (!bySight && other.worn > mine.worn - 0.03)) return false;
  }
  return true;
}

/** Intersection over union of two boxes [x, y, w, h]. */
function overlap(a, b) {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a[2] * a[3] + b[2] * b[3] - w * h);
}

const good = (f) => f.score >= RULES.minScore && (f.sharpness ?? 0) >= RULES.minSharpness && Math.min(f.w, f.h) >= RULES.minSize;

/** Mean of the three best matches among the examples within `window` days; without a date every example counts. */
function score(vec, day, examples, window) {
  let a = -1; let b = -1; let c = -1; let n = 0;
  for (const e of examples) {
    if (day !== null && e.day !== null && Math.abs(e.day - day) > window) continue;
    const s = dot(vec, e.vec); n++;
    if (s > a) { c = b; b = a; a = s; } else if (s > b) { c = b; b = s; } else if (s > c) c = s;
  }
  if (!n) return null;
  // With one or two examples a single lucky match must not decide.
  return n >= 3 ? (a + b + c) / 3 : n === 2 ? (a + b) / 2 - 0.02 : a - 0.04;
}

const windowFor = (person, day) => (person.birth && day !== null && 1970 + day / 365.25 - person.birth < RULES.childAge ? RULES.childWindow : RULES.window);

/**
 * Best and second best person for a face. `near` is false if only examples from other times exist: then it is
 * only ever a question. Persons already on the picture and rejected ones are left out.
 */
function bestPerson(face, persons, excluded) {
  const all = [...persons];
  let best = null; let second = 0;
  for (const p of all) {
    if (excluded.has(p.id) || (p.birth && face.day !== null && 1970 + face.day / 365.25 < p.birth)) continue; // not born yet
    let s = score(face.vec, face.day, p.examples, windowFor(p, face.day));
    const near = s !== null;
    if (!near) s = score(face.vec, null, p.examples, 0);
    if (s === null) continue;
    if (!best || s > best.score) { second = best ? best.score : second; best = { id: p.id, score: s, near, person: p }; } else if (s > second) second = s;
  }
  if (!best) return null;
  const { person, ...found } = best;
  return { ...found, second, lone: lone(person, face.day, all) };
}

/**
 * Whether this is, or may be, a child nobody can be confused with yet. Without birth years a second person without
 * one counts as the other child.
 */
function lone(person, day, persons) {
  if (person.birth && (day === null || 1970 + day / 365.25 - person.birth >= RULES.loneAge)) return false;
  return !persons.some((o) => o.id !== person.id && (person.birth ? !!o.birth && Math.abs(o.birth - person.birth) <= RULES.rivalYears : !o.birth));
}

/** 'auto', 'ask' or null. */
function verdict(best, face, day = null) {
  if (!best || best.score < RULES.ask) return null;
  const need = Math.max(face.good ? RULES.auto : RULES.autoWeak, best.lone ? RULES.autoLone : 0);
  const sure = best.near && best.score >= need && best.score - best.second >= RULES.margin;
  return sure || (!best.lone && sameDaySure(best, face, day)) ? 'auto' : 'ask';
}

module.exports = { RULES, unit, unitBytes, dot, overlap, good, score, windowFor, bestPerson, verdict };
