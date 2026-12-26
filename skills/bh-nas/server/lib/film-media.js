'use strict';
/** The media list of a film: what the Beamer learns about each picture and clip, and where the server gets it. */

/** Fitted into the screen; 0 x 0 while the size is unknown, the Beamer then takes the real one. */
function frame(p) {
  if (!p.width || !p.height) return { w: 0, h: 0 };
  const ratio = p.width / p.height;
  const width = Math.sqrt((p.pixels || 12e6) * ratio); const scale = Math.min(1, 1920 / width, 1080 / (width / ratio));
  return { w: Math.round(width * scale), h: Math.round((width / ratio) * scale) };
}
const round = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
function focus(faces) {
  const total = faces.reduce((s, f) => s + f.w * f.h, 0);
  if (!total) return [0.5, 0.5];
  const mean = (of) => round(faces.reduce((s, f) => s + of(f) * f.w * f.h, 0) / total);
  return [mean((f) => f.x + f.w / 2), mean((f) => f.y + f.h / 2)];
}
/** [x, y, w, h] around all faces, for effects and words to keep clear of. */
function area(faces) {
  if (!faces.length) return null;
  const x = round(Math.min(...faces.map((f) => f.x))); const y = round(Math.min(...faces.map((f) => f.y)));
  return [x, y, round(Math.max(...faces.map((f) => f.x + f.w)) - x), round(Math.max(...faces.map((f) => f.y + f.h)) - y)];
}
const around = (box) => (box ? { area: box } : {});

function collect() {
  const media = []; const sources = []; const index = new Map();
  const push = (entry, source) => { media.push(entry); sources.push(source); return media.length - 1; };
  function photo(x) {
    if (!index.has(x.path)) index.set(x.path, push({ type: 'photo', ...frame(x), focus: focus(x.lead || x.faces), faces: x.faces.length, ...around(area(x.faces)) }, { type: 'photo', path: x.path }));
    return index.get(x.path);
  }
  /** A clip is followed by its last frame, a photo entry of its own (`still`). */
  function clip(x) {
    if (index.has(x.path)) return index.get(x.path);
    const m = x.meta;
    const seen = { w: m.w, h: m.h, focus: m.focus || [0.5, 0.5], faces: m.faces || 0, ...around(m.area) };
    const entry = { type: 'clip', ...seen, ms: m.ms, ...(m.sound ? { sound: true } : {}), ...(x.live_of ? { live: true } : {}) };
    const k = push(entry, { type: 'clip', path: x.path, size: x.size });
    if (m.last) entry.still = push({ type: 'photo', ...seen }, { type: 'last', path: x.path, size: x.size });
    index.set(x.path, k);
    return k;
  }
  return { media, sources, photo, clip };
}

module.exports = { collect, frame, focus, area };
