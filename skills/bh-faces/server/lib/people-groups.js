'use strict';
/**
 * Unnamed groups: one person in one stretch of life. Kept in memory as a sum vector and a few examples per group.
 * Two faces of one picture never share a group.
 */
const { RULES, dot, score } = require('./people-match.js');

const EXAMPLES = 12; const CANDIDATES = 6;

class Groups {
  constructor() { this.map = new Map(); }

  add(id, face) {
    let g = this.map.get(id);
    if (!g) { g = { id, sum: new Float32Array(face.vec.length), centre: new Float32Array(face.vec.length), examples: [], photos: new Set(), days: new Set(), min: Infinity, max: -Infinity, size: 0 }; this.map.set(id, g); }
    g.size++; g.photos.add(face.photo); if (face.exact) g.days.add(face.day);
    if (face.day !== null) { g.min = Math.min(g.min, face.day); g.max = Math.max(g.max, face.day); }
    let n = 0;
    for (let i = 0; i < g.sum.length; i++) { g.sum[i] += face.vec[i]; n += g.sum[i] * g.sum[i]; }
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < g.sum.length; i++) g.centre[i] = g.sum[i] / n;
    // The first half stays as it was, the second follows the newest faces.
    if (g.examples.length < EXAMPLES) g.examples.push(face); else g.examples[EXAMPLES / 2 + (g.size % (EXAMPLES / 2))] = face;
    return g;
  }

  /** The group a face belongs to, or null. */
  find(face) {
    const top = [];
    for (const g of this.map.values()) {
      if (face.day !== null && g.size && g.min !== Infinity && (face.day < g.min - RULES.groupWindow || face.day > g.max + RULES.groupWindow)) continue;
      const s = dot(face.vec, g.centre);
      if (s < RULES.ask || (top.length === CANDIDATES && s <= top[top.length - 1].s) || g.photos.has(face.photo)) continue;
      top.push({ g, s }); top.sort((a, b) => b.s - a.s); if (top.length > CANDIDATES) top.pop();
    }
    let best = null;
    for (const { g } of top) {
      const s = score(face.vec, face.day, g.examples, RULES.groupWindow);
      const need = RULES.join - (face.exact && g.days.has(face.day) ? RULES.groupDay : 0);
      if (s !== null && s >= need && (!best || s > best.s)) best = { id: g.id, s };
    }
    return best;
  }

  /** Whether two groups are one person at one time. */
  alike(a, b) {
    if (a.min !== Infinity && b.min !== Infinity && (a.min > b.max + RULES.groupWindow || b.min > a.max + RULES.groupWindow)) return false;
    if (dot(a.centre, b.centre) < RULES.merge - 0.04) return false;
    for (const p of b.photos) if (a.photos.has(p)) return false;
    let sum = 0; let n = 0;
    for (const e of b.examples) { const s = score(e.vec, e.day, a.examples, RULES.groupWindow); if (s !== null) { sum += s; n++; } }
    return n > 0 && sum / n >= RULES.merge;
  }

  absorb(into, from) {
    for (let i = 0; i < into.sum.length; i++) into.sum[i] += from.sum[i];
    let n = 0; for (let i = 0; i < into.sum.length; i++) n += into.sum[i] * into.sum[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < into.sum.length; i++) into.centre[i] = into.sum[i] / n;
    into.size += from.size; into.min = Math.min(into.min, from.min); into.max = Math.max(into.max, from.max);
    for (const p of from.photos) into.photos.add(p);
    for (const d of from.days) into.days.add(d);
    into.examples = [...into.examples.slice(0, EXAMPLES / 2), ...from.examples.slice(0, EXAMPLES / 2)];
    this.map.delete(from.id);
  }
}

module.exports = { Groups };
