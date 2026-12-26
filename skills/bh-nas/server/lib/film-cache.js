'use strict';
/**
 * Film clips prepared at night, in the family folder: <key>.mp4, <key>.jpg (still picture) and <key>.json.
 * Capped; what was not used for the longest time goes first.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CAP_BYTES = 6 * 1024 ** 3;
const RETRY_FAILED_MS = 14 * 86_400_000;
const EXT = ['mp4', 'jpg', 'last.jpg', 'json'];
const MAX_TRIES = 3; const MIN_FREE_BYTES = 2 * 1024 ** 3;

const dir = () => process.env.BH_FILM_CACHE || path.join(process.env.BH_FAMILY_DIR || '.', 'film-cache');
const cap = () => Number(process.env.BH_FILM_CACHE_BYTES) || CAP_BYTES;
const keyOf = (video) => crypto.createHash('sha256').update(video).digest('hex').slice(0, 24);
const at = (key, ext) => path.join(dir(), `${key}.${ext}`);
function write(file, data) {
  const tmp = `${file}.tmp`;
  try { fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
const readMeta = (key) => { try { return JSON.parse(fs.readFileSync(at(key, 'json'), 'utf8')); } catch { return null; } };

/** { key, file, still, meta } of a prepared clip, or null. A changed file (other size) counts as not prepared. */
function get(video, size) {
  const key = keyOf(video); const meta = readMeta(key);
  if (!meta || (size !== undefined && meta.size !== size) || !fs.existsSync(at(key, 'mp4'))) return null;
  return { key, file: at(key, 'mp4'), still: at(key, 'jpg'), last: at(key, 'last.jpg'), meta };
}
function touch(key) { const now = new Date(); for (const e of EXT) { try { fs.utimesSync(at(key, e), now, now); } catch { /* evicted meanwhile */ } } }

function entries() {
  let names = [];
  try { names = fs.readdirSync(dir()); } catch { return []; }
  return names.filter((n) => n.endsWith('.json')).map((n) => {
    const key = n.slice(0, -5); let bytes = 0; let used = 0;
    for (const e of EXT) { try { const s = fs.statSync(at(key, e)); bytes += s.size; used = Math.max(used, s.mtimeMs); } catch { /* part missing */ } }
    return { key, bytes, used };
  });
}
/** The videos that have a clip, without asking for each video of the index. */
const clipped = () => new Set(entries().map((e) => readMeta(e.key)?.path));
const total = () => entries().reduce((n, e) => n + e.bytes, 0);
function prune() {
  const list = entries().sort((a, b) => a.used - b.used);
  let bytes = list.reduce((n, e) => n + e.bytes, 0);
  for (const e of list) {
    if (bytes <= cap()) break;
    removed++; for (const ext of EXT) fs.rmSync(at(e.key, ext), { force: true });
    bytes -= e.bytes;
  }
}

function put(video, size, { clip, still, last, meta }) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const key = keyOf(video);
  write(at(key, 'mp4'), clip);
  if (still) write(at(key, 'jpg'), still);
  if (last) write(at(key, 'last.jpg'), last);
  write(at(key, 'json'), JSON.stringify({ ...meta, last: !!last, path: video, size }));
  for (const e of ['fail', 'tries']) fs.rmSync(at(key, e), { force: true });
  prune();
}
let removed = 0; // counts clips taken out, so that the night looks at its events again
function remove(video) { removed++; for (const e of EXT) fs.rmSync(at(keyOf(video), e), { force: true }); }
/** Notes what the Synology said about the original of a stored clip; the index never learns that a video was replaced. */
function stamp(video, { size, mtime }) { const key = keyOf(video); const meta = readMeta(key); if (meta) try { write(at(key, 'json'), JSON.stringify({ ...meta, origin: [size, mtime] })); } catch { /* asked again next time */ } }
function fail(video) { fs.mkdirSync(dir(), { recursive: true, mode: 0o700 }); write(at(keyOf(video), 'fail'), ''); }
const failed = (video) => { try { return Date.now() - fs.statSync(at(keyOf(video), 'fail')).mtimeMs < RETRY_FAILED_MS; } catch { return false; } };
const full = () => total() >= cap() * 0.95;
/** Counts a cut that broke off; after three the video is given up for a while. Returns whether it is. */
function attempt(video) {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const file = at(keyOf(video), 'tries'); let n = 0;
  try { n = Number(fs.readFileSync(file, 'utf8')) || 0; } catch { /* first time */ }
  if (n + 1 < MAX_TRIES) { write(file, String(n + 1)); return false; }
  fs.rmSync(file, { force: true }); fail(video);
  return true;
}
/** Is there room on the disk for another clip? */
function room() {
  try { fs.mkdirSync(dir(), { recursive: true, mode: 0o700 }); const s = fs.statfsSync(dir()); return s.bavail * s.bsize >= (Number(process.env.BH_FILM_FREE_BYTES) || MIN_FREE_BYTES); } catch { return false; }
}

/** For the classification of work pictures: the small JPEG that stands for a video, or null while no clip is prepared. */
function stillOf(video) { try { return fs.readFileSync(at(keyOf(video), 'jpg')); } catch { return null; } }
/** Every video that has a still, as { path, file }. */
const stills = () => entries().map((e) => ({ path: readMeta(e.key)?.path, file: at(e.key, 'jpg') })).filter((s) => s.path && fs.existsSync(s.file));

module.exports = { get, put, touch, remove, clipped, generation: () => removed, stamp, fail, failed, attempt, room, full, total, prune, stillOf, stills, keyOf, dir };
