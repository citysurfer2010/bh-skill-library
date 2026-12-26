'use strict';
/** The picture stream: one session at a time, fetched one picture at a time so the Synology stays relaxed. */
const { call, download } = require('./dsm.js');
const { parseAlbum, albumId, isHidden, withoutDuplicates, spread, shuffled } = require('./photo-pick.js');
const { sources } = require('./photo-sources.js');
const lookalikes = require('./photo-twins.js');
const shows = require('./photo-shows.js');
const { topicFilter } = require('./photo-topics.js');
const { hiddenPhotos } = require('./photo-people.js');
const { imageSize } = require('./image-size.js');

const ALBUM_MAX = 60;
const PER_RANDOM_ALBUM = 12;
const ALBUMS_TTL_MS = 6 * 3600_000;
const MAX_DEPTH = 2;
const MAX_TRIES = 8;
const MAX_FILE_BYTES = 14 * 1024 * 1024;

const SCREEN_TIMEOUT_MS = 60_000;
const list = async (dir) => (await call('SYNO.FileStation.List', 2, 'list', { folder_path: dir, limit: '2000', additional: JSON.stringify(['size', 'time']) })).files;

/** Tizen cannot show HEIC: the isolated face worker turns it into an upright JPEG sized for the beamer. */
async function realConvert(body, fit) {
  if (!process.env.BH_FACES_URL) return null;
  const res = await fetch(`${process.env.BH_FACES_URL}/jpeg${fit ? `?fit=${fit}` : ''}`, { method: 'POST', headers: { 'content-type': 'image/heic' }, body, signal: AbortSignal.timeout(SCREEN_TIMEOUT_MS) });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}
let convert = realConvert;
const setConverter = (fn) => { convert = fn || realConvert; };
const isJpeg = (b) => b[0] === 0xFF && b[1] === 0xD8;
const isHeif = (b) => b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp' && /^(hei[cmsx]|hev[cx]|mif1|msf1)$/.test(b.toString('latin1', 8, 12));

async function realSink(photo) {
  const res = await fetch(`${process.env.BH_AUTH_INTERNAL}/screen-photo`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BH_SCREEN_WRITE}` }, body: JSON.stringify(photo), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Anzeige lehnt das Bild ab (${res.status})`);
}
let sink = realSink;
let albumsCache = null; let albumsAt = 0;
let session = null;
const reset = (s) => { sink = s || realSink; albumsCache = null; albumsAt = 0; session = null; lookalikes.reset(); };

/** Albums of one source. The classic album folder keeps its ids; other sources get their own, so names never collide. */
async function albumsOf(src) {
  const tag = (a) => (src.id === 'bilder' ? a : { ...a, id: albumId(`${src.id}/${a.name}`) });
  if (src.layout === 'year-month') {
    const out = [];
    for (const year of (await list(src.root)).filter((f) => f.isdir && /^(?:19|20)\d{2}$/.test(f.name))) {
      for (const m of (await list(year.path)).filter((f) => f.isdir && new RegExp(`^${year.name}-(0[1-9]|1[0-2])$`).test(f.name))) {
        out.push(tag({ ...parseAlbum(m.name), path: m.path, auto: true }));
      }
    }
    return out;
  }
  return (await list(src.root)).filter((f) => f.isdir).map((f) => { const a = parseAlbum(f.name); return a && tag({ ...a, path: f.path }); }).filter(Boolean);
}

async function albums() {
  if (albumsCache && Date.now() - albumsAt < ALBUMS_TTL_MS) return albumsCache;
  const parsed = [];
  for (const src of sources()) {
    // One unreachable source must not take the others down.
    try { parsed.push(...await albumsOf(src)); } catch (e) { if (typeof e.code !== 'number') throw e; }
  }
  albumsCache = parsed.sort((a, b) => b.sort.localeCompare(a.sort) || a.label.localeCompare(b.label, 'de'));
  albumsAt = Date.now();
  return albumsCache;
}

async function picturesIn(dir, depth = 0) {
  const files = await list(dir); const found = files.filter((f) => !f.isdir);
  if (depth >= MAX_DEPTH) return found;
  for (const sub of files.filter((f) => f.isdir && !isHidden(f.name))) found.push(...await picturesIn(sub.path, depth + 1));
  return found;
}

async function fill(s, album, count) {
  const copies = lookalikes.paths();
  const hidden = hiddenPhotos(); // "nicht zeigen" has no exception, also not for a picked album
  const files = (await picturesIn(album.path)).filter((f) => !copies.has(f.path) && !hidden.has(f.path));
  const pick = (list) => spread(withoutDuplicates(list, s.seen), count);
  // A picked album that a person named shows all. A month album of a phone, picked too, leaves work and paperwork out
  // (unsure stays, as on a trip) unless nothing would remain.
  const allowed = s.album && !album.auto ? () => true : topicFilter();
  let chosen = pick(files.filter((f) => allowed(f.path, undefined, Boolean(s.album))));
  if (!chosen.length && s.album) chosen = pick(files);
  chosen.forEach((f) => s.seen.add(f.additional.size));
  s.queue.push(...chosen.map((f) => ({ path: f.path, caption: album.when ? `${album.label} · ${album.when}` : album.label })));
}

async function open(start) {
  if (/^(s[0-9a-f]{12}|series[a-z]+|own[0-9a-f]{12})$/.test(start)) {
    const queue = shows.play(start);
    if (!queue) throw new Error('Bilderschau nicht gefunden');
    const allowed = topicFilter(); // fresher than the cached events: a picture marked as work just now stays out
    return { album: true, pool: [], queue: queue.filter((e) => allowed(e.path, undefined, e.trip)), bag: [], seen: new Set(), shown: 0 };
  }
  const all = await albums();
  const year = /^y(\d{4})$/.exec(start)?.[1];
  const pool = year ? all.filter((a) => a.year === year) : all;
  const album = start === 'all' || year ? null : all.find((a) => a.id === start);
  if ((start !== 'all' && !year && !album) || !pool.length) throw new Error('Album nicht gefunden');
  const s = { album, pool, queue: [], bag: album ? [] : shuffled(pool), seen: new Set(), shown: 0 };
  if (album) await fill(s, album, ALBUM_MAX);
  return s;
}

/** Next queue entry; in "all albums" mode the bag refills so that the stream never ends. */
async function nextEntry(s) {
  for (let i = 0; !s.queue.length && !s.album && i < MAX_TRIES; i++) {
    if (!s.bag.length) { s.bag = shuffled(s.pool); s.seen = new Set(); }
    await fill(s, s.bag.pop(), PER_RANDOM_ALBUM);
  }
  const hidden = hiddenPhotos(); // someone may have been hidden while the stream runs
  let entry = s.queue.shift();
  while (entry && hidden.has(entry.path)) entry = s.queue.shift();
  return entry || null;
}

const FILM_BYTES = 1.5 * 1024 * 1024;
const small = (b) => { const s = imageSize(b); return !!s && s.width <= 1920 && s.height <= 1080 && b.length <= FILM_BYTES; };

/** One picture as JPEG, HEIC converted on the server; null if it cannot be shown. fit 'film' also shrinks a big JPEG. */
async function loadPicture(file, fit) {
  const res = await download(file, MAX_FILE_BYTES + 1);
  if (res.truncated) return null;
  const jpeg = isJpeg(res.body);
  if (!jpeg && !isHeif(res.body)) return null;
  if (jpeg && (!fit || small(res.body))) return res.body;
  try { const body = await convert(res.body, fit); if (body && isJpeg(body)) return body; } catch { /* below */ }
  return jpeg ? res.body : null; // without the converter the display service shrinks it
}

async function pushNext(start) {
  if ((start && start !== 'next') || !session) { session = null; session = await open(start && start !== 'next' ? start : 'all'); }
  const s = session;
  for (let i = 0; i < MAX_TRIES; i++) {
    const entry = await nextEntry(s);
    if (!entry) { await sink({ done: true, empty: !s.shown }); return { done: true, shown: s.shown }; }
    let body;
    try { body = await loadPicture(entry.path); } catch { continue; }
    if (!body) continue;
    if (session !== s) return { stale: true };
    await sink({ data: body.toString('base64'), caption: entry.caption });
    s.shown++;
    return { caption: entry.caption };
  }
  throw new Error('Die Synology liefert gerade keine Bilder');
}

module.exports = { albums, pushNext, loadPicture, reset, setConverter };
