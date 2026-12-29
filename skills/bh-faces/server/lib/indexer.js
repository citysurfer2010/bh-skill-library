'use strict';
/** Works through the albums one small step at a time, so whoever drives it decides the pace. */
const fs = require('fs');
const path = require('path');
const { call, download } = require('../../../bh-nas/server/lib/dsm.js');
const { parseAlbum, isHidden } = require('../../../bh-nas/server/lib/photo-pick.js');
const store = require('./store.js');
const { readGps } = require('./exif-gps.js');
const videos = require('./videos.js');
const { imageSize } = require('../../../bh-nas/server/lib/image-size.js');
const { sources, kindOfName, sniff, CONTENT_TYPE, classify } = require('./sources.js');

// Touching this file stops all background work on the Synology, e.g. while it recovers from an update.
const nasPaused = () => fs.existsSync(path.join(process.env.BH_FAMILY_DIR || '/nonexistent', 'nas-pause'));

const ALBUM_LIST_TTL_MS = 24 * 3600_000;
const MAX_DEPTH = 2;
const MAX_FILE_BYTES = 14 * 1024 * 1024;
const ANALYZE_TIMEOUT_MS = 90_000; // HEIC takes longer to decode than JPEG on the small server
const MAX_ATTEMPTS = 3;
const PAGE = 3000;
const PLACE_BATCH = 20; const HEADER_BYTES = 64 * 1024; // the place is in the first 64 KB, so 20 headers cost less than one picture

/** All entries of a folder, page by page, so a busy month is never cut off. */
async function list(dir) {
  const files = [];
  for (;;) {
    const data = await call('SYNO.FileStation.List', 2, 'list', { folder_path: dir, offset: String(files.length), limit: String(PAGE), additional: JSON.stringify(['size', 'time']) });
    files.push(...(data.files || []));
    if (!data.files?.length || !(files.length < Number(data.total))) return files;
  }
}

class AnalyzerError extends Error {
  constructor(message, countsAsAttempt) { super(message); this.countsAsAttempt = countsAsAttempt; }
}

async function realAnalyze(body, contentType, { faces = true } = {}) {
  let res;
  try {
    res = await fetch(`${process.env.BH_FACES_URL}/analyze${faces ? '' : '?faces=0'}`, { method: 'POST', headers: { 'content-type': contentType }, body, signal: AbortSignal.timeout(ANALYZE_TIMEOUT_MS) });
  } catch (e) {
    // Not reachable at all (container restarting): no fault of the picture. Dropped mid-request or too slow: may well be the picture.
    const code = e.cause?.code || e.code;
    throw new AnalyzerError('Gesichtsanalyse nicht erreichbar', !['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH'].includes(code));
  }
  if (res.status === 422) return null;
  if (res.status === 503) throw new AnalyzerError('Gesichtsanalyse ist beschäftigt', false); // busy: not the picture's fault
  if (!res.ok) throw new AnalyzerError(`Gesichtsanalyse antwortet mit ${res.status}`, true);
  return res.json();
}
let analyze = realAnalyze;
const setAnalyzer = (fn) => { analyze = fn || realAnalyze; };

const yearMonth = (name) => /^((?:19|20)\d{2})-(0[1-9]|1[0-2])$/.exec(name);

/** A missing or unreadable source must not hold up the others. */
async function albumsOf(src) {
  if (src.layout === 'year-month') {
    const out = [];
    for (const year of (await list(src.root)).filter((f) => f.isdir && /^(?:19|20)\d{2}$/.test(f.name))) {
      for (const m of (await list(year.path)).filter((f) => f.isdir && yearMonth(f.name)?.[1] === year.name)) {
        out.push({ path: m.path, name: m.name, sort: m.name.replace('-', ''), mtime: m.additional?.time?.mtime || 0 });
      }
    }
    return out;
  }
  return (await list(src.root)).filter((f) => f.isdir).map((f) => ({ f, a: parseAlbum(f.name) })).filter((x) => x.a)
    .map(({ f, a }) => ({ path: f.path, name: f.name, sort: a.sort, mtime: f.additional?.time?.mtime || 0 }));
}

async function refreshAlbums() {
  const srcs = sources();
  const key = JSON.stringify(srcs.map((s) => [s.id, s.root, s.layout]));
  if (store.getMeta('sourcesKey') === key && Date.now() - Number(store.getMeta('albumsAt') || 0) < ALBUM_LIST_TTL_MS) return;
  for (const src of srcs) {
    let albums;
    try { albums = await albumsOf(src); } catch (e) { if (typeof e.code !== 'number') throw e; continue; }
    for (const a of albums) store.upsertAlbum({ ...a, source: src.id });
  }
  store.setMeta('sourcesKey', key);
  store.setMeta('albumsAt', Date.now());
}

async function entriesIn(dir, depth = 0) {
  const files = await list(dir); const found = files.filter((f) => !f.isdir);
  if (depth >= MAX_DEPTH) return found;
  for (const sub of files.filter((f) => f.isdir && !isHidden(f.name))) found.push(...await entriesIn(sub.path, depth + 1));
  return found;
}

/** A folder that is gone must not stop the queue. */
const folderOrNothing = (dir) => entriesIn(dir).catch((e) => { if (typeof e.code !== 'number') throw e; return []; });

async function scan(album) {
  const entries = await entriesIn(album.path);
  const { pictures, skipped } = classify(entries);
  videos.record(album, entries);
  let added = 0;
  for (const f of pictures) if (store.addPhoto(album, f, kindOfName(f.name))) added++;
  store.markScanned(album, skipped);
  return { scanned: album.name, added, skipped };
}

/** The server keeps the newest downloads of some sources itself; reading those spares the Synology. */
function localCopy(photo) {
  const src = sources().find((s) => s.id === photo.source);
  if (!src?.local || !photo.path.startsWith(`${src.root}/`)) return null;
  const rel = photo.path.slice(src.root.length + 1);
  if (rel.split('/').includes('..')) return null;
  const file = path.join(src.local, ...rel.split('/'));
  try { return fs.statSync(file).size === photo.size ? fs.readFileSync(file) : null; } catch { return null; }
}

/**
 * Loads one picture once and lets the worker do everything in one go: faces, perceptual hash, capture time.
 * withFaces = false is the later hash for pictures analysed before hashes existed; their faces stay as they are.
 */
async function analyzePhoto(photo, withFaces = true) {
  // A picture that only lacks its hash is never written off: its faces are fine, it just stays without lookalike check.
  const giveUp = () => { if (withFaces) store.markPhoto(photo.path, 'error'); else store.markHashless(photo.path); return withFaces ? { error: true } : { hashed: false }; };
  let body = localCopy(photo); let local = true;
  if (!body) {
    local = false;
    let res;
    // Only the Synology's verdict on this file is final; an unreachable Synology must not write off the picture.
    try { res = await download(photo.path, MAX_FILE_BYTES + 1); } catch (e) { if (typeof e.code !== 'number') throw e; return giveUp(); }
    if (res.truncated) return giveUp();
    body = res.body;
  }
  const kind = sniff(body);
  if (!kind) return giveUp();
  let result;
  try { result = await analyze(body, CONTENT_TYPE[kind], { faces: withFaces }); } catch (e) {
    if (e.countsAsAttempt && store.addAttempt(photo.path) >= MAX_ATTEMPTS) return giveUp();
    throw e;
  }
  if (!result) return giveUp();
  const { twin } = store.saveResult(photo.path, result, withFaces);
  require('./topic-store.js').record(photo.path, result);
  const people = require('./people-db.js');
  people.saveTorsos(photo.path, result.faces);
  people.restore(); // at once: "nicht zeigen" also holds for a larger copy that just took over
  const out = withFaces ? { faces: twin ? 0 : (result.faces || []).length } : { hashed: true };
  if (twin) out.twin = true;
  if (local) out.local = true;
  return out;
}

/** Reads place and size of a few pictures from the start of their files. The picture itself is neither loaded nor analysed. */
async function readPlaces(photos) {
  let known = 0;
  for (const photo of photos) {
    let body = localCopy(photo);
    if (!body) {
      try { body = (await download(photo.path, HEADER_BYTES)).body; } catch (e) { if (typeof e.code !== 'number') throw e; store.savePlace(photo.path, 2); store.saveSize(photo.path); continue; }
    }
    store.saveSize(photo.path, imageSize(body.subarray(0, HEADER_BYTES * 2)));
    const { gps } = readGps(body.subarray(0, HEADER_BYTES * 2));
    if (photo.place_state !== null && photo.place_state !== undefined) continue; // only the size was missing
    store.savePlace(photo.path, gps ? 1 : 0, gps);
    if (gps) known++;
  }
  return { places: photos.length, known };
}

/** Video data of one album or a few video headers; null if nothing of it waits. */
async function videoData() {
  const unread = videos.nextAlbum();
  if (unread) return { videoAlbum: unread.name, videos: videos.record(unread, await folderOrNothing(unread.path)) };
  const headers = videos.nextHeaders();
  return headers.length ? videos.readHeaders(headers) : null;
}
async function placeData() {
  const unplaced = store.nextPlaces(PLACE_BATCH);
  return unplaced.length ? readPlaces(unplaced) : null;
}
/** Both, without any picture analysis: the topic run gives them a step after every ten pictures. */
const metaStep = async () => (await videoData()) || placeData();

/** One step: read a new album, or analyse the next picture. New albums come first, so the queue reflects everything known. */
async function step() {
  if (nasPaused()) return { paused: true };
  await refreshAlbums();
  const album = store.nextAlbum();
  if (album) return scan(album);
  const photo = store.nextPending();
  if (photo) return analyzePhoto(photo);
  const video = await videoData();
  if (video) return video;
  const older = store.nextBackfill();
  if (older) return analyzePhoto(older, false);
  return (await placeData()) || { done: true };
}

/** The configured analyzer and the local copy, for the topic run (topic-run.js). */
const look = (body, type) => analyze(body, type, { faces: false });
module.exports = { step, setAnalyzer, AnalyzerError, analyzePhoto, localCopy, look, nasPaused, metaStep };
