'use strict';
/**
 * One film at a time: build the storyboard, hand it to the display service, then load exactly the media it asks for,
 * one file at a time so the Synology stays relaxed. Nothing about a picture appears in a result.
 */
const fs = require('fs');
const shows = require('./photo-shows.js');
const { readRange } = require('./dsm.js');
const { loadPicture } = require('./photos.js');
const data = require('./film-data.js');
const cache = require('./film-cache.js');
const { choose, seeded } = require('./film-select.js');
const { build } = require('./film-script.js');
const soundtrack = require('./film-music.js');
const { imageSize } = require('./image-size.js');
const prepare = require('./film-prepare.js');

const PICTURES = { single: 46, series: 64 };
const HEADER_BYTES = 128 * 1024; const HEADER_BUDGET_MS = 20_000; const WAIT_S = 20; const MAX_TRIES = 3;
const START_DEADLINE_MS = 45_000; // the Beamer app gives up after 60 s
const BEAMER_QUIET_MS = 20 * 60_000; const MAX_UNKNOWN = 5;

async function realAuth(method, route, { body, type, json } = {}) {
  const res = await fetch(`${process.env.BH_AUTH_INTERNAL}${route}`, {
    method, body: json ? JSON.stringify(json) : body, signal: AbortSignal.timeout(40_000),
    headers: { authorization: `Bearer ${process.env.BH_SCREEN_WRITE}`, ...(json ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) },
  });
  if (res.status === 404) return { done: true };
  if (!res.ok) throw new Error(`Anzeige lehnt den Film ab (${res.status})`);
  return res.status === 204 ? {} : res.json();
}
let auth = realAuth; let deadline = START_DEADLINE_MS;
let session = null; let fedAt = 0; let starts = 0; let posting = Promise.resolve();
const reset = (fake, ms) => { auth = fake || realAuth; deadline = ms || START_DEADLINE_MS; session = null; fedAt = 0; posting = Promise.resolve(); };
/** A show is on: media just delivered, or a film the display service still holds with a Beamer that asked lately. */
const busy = () => Date.now() - fedAt < 180_000 || (!!session && Date.now() - session.seen < BEAMER_QUIET_MS);

/** Announcements go out one after the other, and only for the newest start: an older one never replaces it. */
function announce(mine, json) {
  const next = posting.then(() => (mine === starts ? auth('POST', '/screen-film', { json }) : null));
  posting = next.catch(() => {});
  return next;
}

/** Pictures whose size the index does not know yet: read the start of the file, within a time budget. */
async function measure(photos) {
  const until = Date.now() + Math.min(HEADER_BUDGET_MS, deadline / 2);
  for (const p of photos) {
    if (p.width && p.height) continue;
    if (Date.now() > until) break;
    try { Object.assign(p, imageSize(await readRange(p.path, 0, HEADER_BYTES) || Buffer.alloc(0))); } catch { /* stays unknown: shown as landscape */ }
  }
}

/** Is the Synology there at all? A verdict about one file (with a code) still means yes. */
async function reachable(file) {
  try { await readRange(file, 0, 16, { signal: AbortSignal.timeout(10_000) }); return true; } catch (e) { return typeof e.code === 'number'; }
}

/** Builds and announces a film. If that fails or takes too long, the Beamer is told, so it does not wait for nothing. */
async function start(id, seed = Math.floor(Math.random() * 2 ** 31)) {
  const mine = ++starts;
  prepare.abort(); // a show goes first
  session = null; fedAt = Date.now();
  if (id === 'stop') { fedAt = 0; return { stopped: true }; }
  const fail = async () => { await announce(mine, { error: 'unreachable' }).catch(() => {}); };
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve('late'), deadline); });
  try {
    const out = await Promise.race([open(mine, id, seed), late]);
    if (out !== 'late') return out;
    if (mine !== starts) return { stale: true };
    await fail(); starts++; // what is still running for this start is not wanted any more
    return { error: 'unreachable' };
  } catch (e) { await fail(); throw e; } finally { clearTimeout(timer); }
}

/** Sizes must be known to lay pictures out; with more than a few unknown, others are chosen. */
async function pictures(photos, count, seed) {
  const chosen = choose(photos, count, seeded(seed));
  await measure(chosen);
  const unknown = chosen.filter((p) => !p.width || !p.height);
  if (unknown.length <= MAX_UNKNOWN) return chosen;
  const sized = new Map(chosen.filter((p) => p.width && p.height).map((p) => [p.path, p]));
  const known = photos.map((p) => sized.get(p.path) ? { ...p, width: sized.get(p.path).width, height: sized.get(p.path).height } : p).filter((p) => p.width && p.height);
  if (known.length + MAX_UNKNOWN < chosen.length) return chosen; // the index does not know enough yet
  const spare = new Set(unknown.slice(0, MAX_UNKNOWN).map((p) => p.path));
  return choose([...known, ...photos.filter((p) => spare.has(p.path))], count, seeded(seed));
}

async function open(mine, id, seed) {
  const show = shows.find(id);
  if (!show) throw new Error('Bilderschau nicht gefunden');
  const random = seeded(seed + 1);
  const { photos, videos, parts } = data.load(show);
  const series = show.type !== 'event';
  if (!photos.length) { await announce(mine, { error: 'empty' }); return { error: 'empty' }; }
  if (!await reachable(photos[0].path)) { await announce(mine, { error: 'unreachable' }); return { error: 'unreachable' }; }
  const chosen = await pictures(photos, series ? PICTURES.series : PICTURES.single, seed);
  if (!chosen.length) { await announce(mine, { error: 'empty' }); return { error: 'empty' }; }
  if (mine !== starts) return { stale: true };
  const clips = videos.map((v) => ({ ...v, meta: cache.get(v.path, v.size)?.meta, rank: random() })).filter((v) => v.meta);
  const silent = show.music === 'none' || !!(await auth('GET', `/screen-film/wish?show=${encodeURIComponent(show.id)}`).catch(() => null))?.silent;
  const { music, file } = silent ? { music: null, file: null } : soundtrack.pick(show, series ? 240 : 150, random);
  const { film, sources } = build({ show: { ...show, parts }, photos: chosen, clips, music });
  const made = await announce(mine, { film: { ...film, ...(silent ? { silent: true } : {}) } });
  if (!made || mine !== starts) return { stale: true };
  session = { id: made.id, sources, music: file, tries: new Map(), seen: Date.now() };
  return { film: made.id, seconds: film.seconds, scenes: film.scenes.length };
}

async function medium(source) {
  if (source.type === 'photo') return { body: await loadPicture(source.path), type: 'image/jpeg' };
  const hit = cache.get(source.path, source.size);
  if (!hit) return { body: null };
  cache.touch(hit.key);
  return source.type === 'last' ? { body: fs.readFileSync(hit.last), type: 'image/jpeg' } : { body: fs.readFileSync(hit.file), type: 'video/mp4' };
}

/** Delivers the next medium the display service asks for. { done } when this film is over or replaced. */
async function step(filmId) {
  const s = session;
  if (!s || s.id !== filmId) return { done: true };
  const next = await auth('GET', `/screen-film/${filmId}/next?wait=${WAIT_S}`);
  if (next.done) { if (session === s) session = null; return { done: true }; }
  if (next.age !== undefined) s.seen = Date.now() - next.age;
  const active = Date.now() - s.seen < BEAMER_QUIET_MS;
  if (next.k === null || next.k === undefined || session !== s) return { idle: true, ...(active ? { active } : {}) };
  prepare.abort(); // a paused show goes on: a cut must not run beside it
  fedAt = Date.now();
  let loaded = { body: null };
  try { loaded = next.k === 'music' ? { body: s.music && fs.readFileSync(s.music), type: 'audio/mpeg' } : await medium(s.sources[next.k]); } catch (e) {
    const tries = (s.tries.get(next.k) || 0) + 1; s.tries.set(next.k, tries);
    if (tries < MAX_TRIES && typeof e.code !== 'number') return { retry: true };
  }
  if (session !== s) return { done: true };
  const route = `/screen-film/${filmId}/${next.k}`;
  if (loaded.body) await auth('PUT', route, { body: loaded.body, type: loaded.type }); else await auth('PUT', `${route}?missing=1`);
  return { delivered: true };
}

module.exports = { start, step, reset, busy };
