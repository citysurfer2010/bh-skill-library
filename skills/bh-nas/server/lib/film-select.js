'use strict';
/** Pure choice of the pictures of a film: sharp and well lit, faces and different people, no bursts, days and views mixed. */
const SAME_PERSON = 0.363; // cosine similarity, the threshold of the SFace model
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** mulberry32: a start value gives the same film again, another one a slightly different film. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const area = (p) => p.faces.reduce((m, f) => Math.max(m, f.w * f.h), 0);
function quality(p) {
  let q = Math.min(p.faces.length, 5) * 0.6 + Math.min(area(p) * 20, 1.5) + Math.min((p.pixels || 0) / 8e6, 1);
  if (p.faces.length) q += clamp(Math.log10(Math.max(...p.faces.map((f) => f.sharpness || 1))) - 1.5, -1, 1.5);
  if (p.lead) q += Math.min(p.lead.reduce((m, f) => Math.max(m, f.w * f.h), 0) * 20, 2); // a person film: their face large
  if (p.psharp) q += clamp(Math.log10(p.psharp) - 2, -1.5, 1);
  if (p.plight !== null && p.plight !== undefined && (p.plight < 45 || p.plight > 215)) q -= 2;
  return q;
}

/** Screenshots and documents that slipped past the classification. */
function isJunk(p) {
  if (/screenshot|bildschirmfoto/i.test(p.path.split('/').pop())) return true;
  if (p.faces.length) return false;
  const tall = p.width && p.height ? p.height / p.width : 0;
  return p.paper > 0.65 || (!p.taken && p.lat === null && tall > 1.9);
}

const seconds = (taken) => (taken ? Date.parse(`${taken.slice(0, 10).replace(/:/g, '-')}T${taken.slice(11)}Z`) / 1000 : null);
function bits(a, b) { let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`); let n = 0; while (x) { x &= x - 1n; n++; } return n; }
function sameShot(a, b) {
  const dt = a.taken && b.taken ? Math.abs(seconds(a.taken) - seconds(b.taken)) : Infinity;
  const distance = a.phash && b.phash ? bits(a.phash, b.phash) : 64;
  return dt <= 3 || distance <= 4 || (distance <= 10 && dt <= 120);
}

const unit = (buf) => { const v = new Float32Array(Uint8Array.from(buf).buffer); const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
/** Gives every face a person number, so that a film does not show the same face all the time. */
function persons(photos) {
  const known = [];
  return new Map(photos.map((p) => [p.path, p.faces.filter((f) => f.fingerprint?.length >= 512).map((f) => {
    const v = unit(f.fingerprint);
    const i = known.findIndex((k) => k.reduce((s, x, j) => s + x * v[j], 0) >= SAME_PERSON);
    return i >= 0 ? i : known.push(v) - 1;
  })]));
}

const view = (p) => (!p.faces.length ? 'place' : area(p) > 0.03 ? 'near' : 'wide');

/** n pictures: the best three always, then day by day in turns. Returned in the order they were taken. */
function choose(photos, n, random) {
  const who = persons(photos); const shown = new Map(); const views = { place: 0, near: 0, wide: 0 };
  const pool = photos.filter((p) => !isJunk(p)).map((p) => { const q = quality(p); return { ...p, quality: q, rank: q + random() * 1.5 + (p.ready ? 1.5 : 0) }; });
  const picked = [];
  const take = (p) => {
    picked.push(p); views[view(p)]++;
    for (const id of who.get(p.path)) shown.set(id, (shown.get(id) || 0) + 1);
  };
  const free = (p) => !picked.some((x) => x.path === p.path || sameShot(x, p));
  for (const p of [...pool].sort((a, b) => b.quality - a.quality)) { if (picked.length >= Math.min(3, n)) break; if (free(p)) take(p); }
  const days = new Map();
  for (const p of pool) { const key = `${p.part}|${p.day || ''}`; if (!days.has(key)) days.set(key, []); days.get(key).push(p); }
  const parts = new Map();
  for (const [, list] of [...days].sort((a, b) => a[0].localeCompare(b[0], 'de', { numeric: true }))) { const no = list[0].part; if (!parts.has(no)) parts.set(no, []); parts.get(no).push(list); }
  const value = (p) => {
    const ids = who.get(p.path);
    const known = ids.length ? ids.reduce((s, id) => s + Math.min(shown.get(id) || 0, 6), 0) / ids.length : 0;
    return p.rank - known * 0.25 - (views[view(p)] / (picked.length || 1)) * 1.2;
  };
  // Every event in turns, so that no year goes empty; more days than pictures are visited spread over the whole time.
  const spreadOut = (list) => (list.length > n / parts.size ? list.map((x, i) => [(i * 0.618) % 1, x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) : list);
  const turns = [...parts.values()].map(spreadOut);
  const order = [];
  for (let i = 0; turns.some((t) => i < t.length); i++) for (const t of turns) if (i < t.length) order.push(t[i]);
  for (let added = true; added && picked.length < n;) {
    added = false;
    for (const queue of order) {
      if (picked.length >= n) break;
      const list = queue.filter(free);
      if (!list.length) continue;
      take(list.reduce((best, p) => (value(p) > value(best) ? p : best))); added = true;
    }
  }
  return picked.sort(byTime);
}
const byTime = (a, b) => a.part - b.part || String(a.taken || '').localeCompare(String(b.taken || '')) || a.path.localeCompare(b.path);

module.exports = { choose, seeded, quality, isJunk, sameShot, byTime };
