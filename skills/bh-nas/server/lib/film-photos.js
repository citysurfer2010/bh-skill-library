'use strict';
/**
 * Film pictures on the disk, already fitted to the screen, so that each is loaded and shrunk only once; their sizes
 * and how long loading takes are remembered too. In <film cache>/photos, capped, the longest unused goes first.
 */
const fs = require('fs');
const path = require('path');
const cache = require('./film-cache.js');
const { loadPicture } = require('./photos.js');
const { readRange, within } = require('./dsm.js');
const { stamps } = require('./film-stamps.js');
const { imageSize } = require('./image-size.js');

const CAP_BYTES = 3 * 1024 ** 3; const HEADER_BYTES = 128 * 1024;
const BOX = { width: 1920, height: 1080 };
const DEFAULT_LOAD_MS = 3500; // HEIC as measured: 1.7 s loading, 1.8 s converting
const LOAD_LIMIT_MS = 90_000; const MAX_TRIES = 3; const STAMP_MS = 3000;

const dir = () => path.join(cache.dir(), 'photos');
const fileOf = (photo) => path.join(dir(), `${cache.keyOf(photo)}.jpg`);
const cap = () => Number(process.env.BH_PHOTO_CACHE_BYTES) || CAP_BYTES;

let removed = 0; // counts pictures taken out, so that the night looks at its events again
let state = null; let bytes = null; let known = new Map(); let limit = LOAD_LIMIT_MS;
const reset = (loadLimit) => { removed++; state = null; bytes = null; known = new Map(); limit = loadLimit || LOAD_LIMIT_MS; };
function index() {
  if (state && state.dir === dir()) return state;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(path.join(dir(), 'index.json'), 'utf8')); } catch { /* new */ }
  state = { dir: dir(), sizes: saved.sizes || {}, loadMs: saved.loadMs || null, origins: saved.origins || {}, tries: saved.tries || {}, later: saved.later || { photos: [], videos: [] } }; bytes = null;
  return state;
}
function write(file, data) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  try { fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
/** Writes what was learnt; a full or read-only disk only means learning it again. */
function save() { const { dir: _, ...keep } = index(); try { write(path.join(dir(), 'index.json'), JSON.stringify(keep)); } catch { /* see above */ } }

/** Was the stored picture made from the file as it is now? Unknown origin counts as no. */
const same = (photo, now) => { const o = index().origins[cache.keyOf(photo)]; return !!o && o[0] === now.size && o[1] === now.mtime; };
function drop(photo) {
  const i = index(); const key = cache.keyOf(photo);
  removed++; fs.rmSync(fileOf(photo), { force: true }); delete i.origins[key]; delete i.sizes[key]; known.delete(photo); bytes = null;
  save();
}
/** Stamps the Synology has just told, so that loading does not ask again. */
const expect = (found) => { for (const [p, s] of found) if (s) known.set(p, s); };
function defer(photos, videos) {
  const i = index();
  i.later = { photos: [...new Set([...i.later.photos, ...photos])], videos: [...new Set([...i.later.videos, ...videos])] };
  save();
}
const deferred = () => index().later;
const clearDeferred = () => { index().later = { photos: [], videos: [] }; save(); };
/** A picture that hung or broke three times is left out. */
const hopeless = (photo) => (index().tries[cache.keyOf(photo)] || 0) >= MAX_TRIES;
const count = (photo) => { const i = index(); const key = cache.keyOf(photo); i.tries[key] = (i.tries[key] || 0) + 1; save(); };

const size = (photo) => { const s = index().sizes[cache.keyOf(photo)]; return s ? { width: s[0], height: s[1] } : null; };
const remember = (photo, s) => { if (s?.width && s.height) index().sizes[cache.keyOf(photo)] = [s.width, s.height]; };
const has = (photo) => fs.existsSync(fileOf(photo));
/** How long loading one picture that is not stored yet takes, in ms. */
const loadMs = () => index().loadMs || DEFAULT_LOAD_MS;
const record = (ms) => { const i = index(); i.loadMs = Math.round(i.loadMs ? i.loadMs * 0.7 + ms * 0.3 : ms); };

const stored = () => { try { return fs.readdirSync(dir()).filter((n) => n.endsWith('.jpg')).map((n) => ({ file: path.join(dir(), n), ...fs.statSync(path.join(dir(), n)) })); } catch { return []; } };
function prune() {
  const list = stored().sort((a, b) => a.mtimeMs - b.mtimeMs);
  bytes = list.reduce((n, f) => n + f.size, 0);
  for (const f of list) {
    if (bytes <= cap() * 0.95) break;
    fs.rmSync(f.file, { force: true }); bytes -= f.size;
  }
}
const full = () => { if (bytes === null) bytes = stored().reduce((n, f) => n + f.size, 0); return bytes >= cap() * 0.9; };

/** Only what really fits the screen is kept: a picture that could not be shrunk is not stored. */
function put(photo, body) {
  const s = imageSize(body);
  if (!s || s.width > BOX.width || s.height > BOX.height) return false;
  try {
    full(); write(fileOf(photo), body); bytes += body.length;
    if (bytes > cap()) prune();
  } catch { return false; }
  return true;
}

/** The picture as a JPEG for the film, or null if it cannot be shown. */
async function load(photo) {
  const file = fileOf(photo);
  try {
    const body = fs.readFileSync(file);
    const now = new Date(); fs.utimesSync(file, now, now);
    return body;
  } catch { /* not stored yet */ }
  const origin = known.get(photo) || (await within(stamps([photo]), STAMP_MS).catch(() => new Map())).get(photo);
  const started = Date.now();
  const body = await within(loadPicture(photo, 'film'), limit);
  if (!body) return null;
  record(Date.now() - started); remember(photo, imageSize(body));
  const i = index(); const key = cache.keyOf(photo);
  if (put(photo, body) && origin) i.origins[key] = [origin.size, origin.mtime]; else delete i.origins[key];
  delete i.tries[key]; save();
  return body;
}

/** Fills in missing sizes: from memory, else from the start of the file, two at a time and only within the budget. */
async function measure(photos, budgetMs) {
  const until = Date.now() + budgetMs;
  const open = [];
  for (const p of photos) {
    if (p.width && p.height) continue;
    const known = size(p.path);
    if (known) Object.assign(p, known); else open.push(p);
  }
  if (!open.length) return;
  let timer;
  const read = async () => {
    for (let p = open.shift(); p && Date.now() < until; p = open.shift()) {
      try {
        const s = imageSize(await readRange(p.path, 0, HEADER_BYTES, { signal: AbortSignal.timeout(Math.max(1, until - Date.now())) }) || Buffer.alloc(0));
        if (s) { Object.assign(p, s); remember(p.path, s); }
      } catch { /* stays unknown: shown as landscape */ }
    }
  };
  // A read that hangs must not hold the start up.
  await Promise.race([Promise.all([read(), read()]), new Promise((r) => { timer = setTimeout(r, budgetMs); })]);
  clearTimeout(timer); open.length = 0;
  save();
}

module.exports = { generation: () => removed, load, measure, has, size, remember, put, full, loadMs, record, save, reset, dir, same, drop, expect, defer, deferred, clearDeferred, hopeless, count };
