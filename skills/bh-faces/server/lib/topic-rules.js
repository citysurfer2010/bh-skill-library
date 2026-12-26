'use strict';
/**
 * The decision for one picture from all hints. Family pictures must not disappear: with any face on it a
 * picture is never called 'work' automatically, and when in doubt it is 'unsure'. Pure functions.
 *
 * item = { path, weighted: {work, paper, private}, faces: {clear, count, any}, taken, lat, lon, vec }
 */
const { cosine } = require('./topic-score.js');

const T = { work: 0.9, paper: 0.6, paperWithFace: 0.9, private: 0.5, pulled: 0.3, series: 3, share: 0.6, likeness: 0.9, keepWork: 0.92 };
const HOUR_S = 3600; const NO_PLACE_S = 1200; const NEAR_M = 300; const SAME_PLACE_M = 500;

/** Seconds of the camera's local time; only differences matter. */
function seconds(taken) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(taken || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : null;
}
const placed = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon);
const metres = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111_320;

/** Same hour at the same place; without a place only a few minutes count. */
function isNeighbour(a, b) {
  const ta = seconds(a.taken); const tb = seconds(b.taken);
  if (ta === null || tb === null || a.path === b.path) return false;
  const gap = Math.abs(ta - tb);
  return placed(a) && placed(b) ? gap <= HOUR_S && metres(a, b) <= NEAR_M : gap <= NO_PLACE_S;
}

/** The picture on its own. */
function alone({ weighted: w, faces }) {
  if (w.paper >= T.paper && (!faces.clear || w.paper >= T.paperWithFace)) return { topic: 'paper', score: w.paper };
  if (w.work >= T.work && !faces.any) return { topic: 'work', score: w.work };
  if (faces.clear && w.private < T.private) return { topic: 'unsure', score: w.work + w.paper };
  if (faces.clear || w.private >= T.private) return { topic: 'private', score: w.private };
  return { topic: 'unsure', score: Math.max(w.work, w.paper) };
}

/** A series of property photos pulls unsure ones along, a family series does the same the other way. */
function withSeries(item, neighbours) {
  const own = alone(item);
  if (!neighbours.length || own.topic === 'paper') return own;
  const all = neighbours.map((n) => ({ ...alone(n), family: n.faces.clear }));
  const work = all.filter((n) => n.topic === 'work').length;
  const family = all.filter((n) => n.family).length;
  const mine = all.filter((n) => n.topic === 'private').length;
  if (own.topic === 'work') return family >= 2 && family >= work && item.weighted.work < T.keepWork ? { topic: 'unsure', score: item.weighted.work } : own;
  if (own.topic !== 'unsure' || item.faces.clear) return own;
  if (!item.faces.any && !family && work >= T.series && work >= T.share * all.length && item.weighted.work >= T.pulled) return { topic: 'work', score: work / all.length };
  if (family >= 1 || mine > all.length / 2) return { topic: 'private', score: item.weighted.private };
  return own;
}

const dayOf = (taken) => (taken || '').slice(0, 10);

/** What a person chose for a very similar picture of the same day and place counts for this one too. */
function likeExample(item, examples) {
  let best = null;
  for (const e of examples) {
    if (e.path === item.path || !dayOf(item.taken) || dayOf(e.taken) !== dayOf(item.taken)) continue;
    if (placed(item) && placed(e) && metres(item, e) > SAME_PLACE_M) continue;
    const likeness = cosine(item.vec, e.vec);
    if (likeness >= T.likeness && (!best || likeness > best.score)) best = { topic: e.topic, score: likeness };
  }
  // An example never turns a picture with a face into work on its own.
  return best && best.topic === 'work' && item.faces.any ? null : best;
}

function decide(item, { neighbours = [], examples = [] } = {}) {
  return likeExample(item, examples) || withSeries(item, neighbours);
}

module.exports = { T, seconds, metres, isNeighbour, alone, decide };
