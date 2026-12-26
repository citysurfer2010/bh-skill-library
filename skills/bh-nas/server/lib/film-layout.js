'use strict';
/** Pure rules for the order of a film: how still pictures form scenes, where clips belong and how years form chapters. */
const { byTime } = require('./film-select.js');

const MAX_CHAPTERS = 12; const CHAPTER_PICTURES = 2;
const STILLS_PER_CLIP = 4;

const portrait = (p) => (p.height || 3) > (p.width || 4); // unknown size: treated as landscape
const sameDay = (a, b) => a.part === b.part && a.day === b.day;

/** Portraits of one day wait for each other; `most` in a row make a trio or a pair. */
function stills(photos, most = 3) {
  const out = []; let waiting = [];
  const flush = () => { if (waiting.length) out.push({ type: waiting.length === 3 ? 'trio' : waiting.length === 2 ? 'pair' : 'photo', items: waiting }); waiting = []; };
  for (const p of photos) {
    if (waiting.length && !sameDay(waiting[0], p)) flush();
    if (!portrait(p)) { out.push({ type: 'photo', items: [p] }); continue; }
    waiting.push(p);
    if (waiting.length >= most) flush();
  }
  flush();
  return out.sort((a, b) => byTime(a.items[0], b.items[0]));
}

/** Two to four times, neighbouring landscape pictures of one event become prints laid next to each other. */
function collages(scenes) {
  const wanted = Math.max(2, Math.min(4, Math.round(scenes.length / 12)));
  const wide = (s) => s.type === 'photo' && !portrait(s.items[0]);
  const out = [...scenes];
  for (let n = 1; n <= wanted; n++) {
    for (let i = Math.floor((n * out.length) / (wanted + 1)); i + 3 <= out.length; i++) {
      const run = out.slice(i, i + 3);
      if (run.every((s) => wide(s) && s.items[0].part === run[0].items[0].part)) { out.splice(i, 3, { type: 'collage', items: run.map((s) => s.items[0]) }); break; }
    }
  }
  return out;
}

const clipValue = (c) => Math.min(c.meta.faces || 0, 4) + (c.meta.sound ? 1 : 0) + c.rank;

/** The best clips that do not crowd each other: each keeps its own place in time, about every fifth scene moves. */
function pickClips(photos, clips) {
  const count = Math.min(clips.length, Math.max(1, Math.round((photos.length * 0.8) / STILLS_PER_CLIP)));
  const gap = Math.max(1, Math.min(STILLS_PER_CLIP, Math.floor(photos.length / (count + 1))));
  const place = (c) => photos.filter((p) => byTime(p, c) <= 0).length;
  const own = new Set(photos.map((p) => p.path));
  const chosen = []; let replaced = 0;
  // Every event gives its best clip before any gives a second one.
  const turn = new Map(); const seen = new Map();
  for (const c of [...clips].sort((a, b) => clipValue(b) - clipValue(a))) { const n = seen.get(c.part) || 0; turn.set(c, n); seen.set(c.part, n + 1); }
  for (const clip of [...clips].sort((a, b) => turn.get(a) - turn.get(b) || clipValue(b) - clipValue(a))) {
    if (chosen.length >= count) break;
    const at = place(clip); const takes = own.has(clip.live_of) ? 1 : 0;
    // A live picture must not take away one of the two pictures a stretch needs.
    if (takes && photos.length - replaced - 1 < CHAPTER_PICTURES) continue;
    if (chosen.every((x) => Math.abs(x.at - at) >= gap)) { chosen.push({ clip, at }); replaced += takes; }
  }
  return chosen.map((x) => x.clip).sort(byTime);
}

/** The scenes of one stretch: stills in order, each clip behind the last picture taken before it. */
function arrange(photos, clips, most) {
  const chosen = pickClips(photos, clips);
  const replaced = new Set(chosen.map((c) => c.live_of).filter(Boolean)); // the live picture replaces its still
  const out = collages(stills(photos.filter((p) => !replaced.has(p.path)), most));
  for (const clip of chosen) {
    let at = 0;
    out.forEach((s, i) => { if (byTime(s.items[0], clip) <= 0) at = i + 1; });
    while (out[at - 1]?.type === 'clip' && out[at]?.items[0].part === clip.part) at++; // not two clips in a row, within the event
    out.splice(at, 0, { type: 'clip', items: [clip] });
  }
  return out;
}

/**
 * Chapters by year. More than twelve years share chapters ("2004–2006"), and a chapter with fewer than two
 * pictures joins its neighbour. Returns [{ text?, photos, clips }].
 */
function sections(photos, clips, yearOf) {
  const years = [...new Set(photos.map(yearOf).filter(Boolean))].sort();
  const count = Math.min(MAX_CHAPTERS, years.length);
  const groups = Array.from({ length: count }, (_, i) => years.slice(Math.floor((i * years.length) / count), Math.floor(((i + 1) * years.length) / count)));
  const size = (g) => photos.filter((p) => g.includes(yearOf(p))).length;
  for (let i = 0; groups.length > 1 && i < groups.length;) {
    if (size(groups[i]) >= CHAPTER_PICTURES) { i++; continue; }
    const into = i ? i - 1 : 1;
    groups[into] = [...groups[into], ...groups[i]].sort();
    groups.splice(i, 1); i = 0;
  }
  if (groups.length < 2) return [{ photos, clips }];
  const of = (x) => { const y = yearOf(x); const i = groups.findIndex((g) => y <= g[g.length - 1]); return i < 0 ? groups.length - 1 : i; };
  return groups.map((g, i) => ({ text: g.length > 1 ? `${g[0]}–${g[g.length - 1]}` : g[0], photos: photos.filter((p) => of(p) === i), clips: clips.filter((c) => of(c) === i) }));
}

module.exports = { portrait, stills, collages, pickClips, arrange, sections, CHAPTER_PICTURES, STILLS_PER_CLIP };
