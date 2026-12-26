'use strict';
/**
 * Night work: cut the clips the films need, newest events first, one video at a time. ffmpeg runs only in the
 * isolated worker (skill bh-faces); the video is streamed there and never stored on the gateway.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const shows = require('./photo-shows.js');
const data = require('./film-data.js');
const cache = require('./film-cache.js');
const { send } = require('./film-source.js');
const realWorker = require('./film-worker.js');
const night = require('./film-night.js');
const { recheck } = require('./film-fresh.js');
const { stamps } = require('./film-stamps.js');
const { within, answers } = require('./dsm.js');

// Not reached at all: no fault of the video, so no attempt is counted.
const HUNG = ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'];
const UNREACHED = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOSPC', 'BUSY'];
const PER_PART = 10; const LIVE_PER_PART = 4; const NEWEST = 5; const ANSWER_AFTER_MS = 40_000;

const paused = () => fs.existsSync(path.join(process.env.BH_FAMILY_DIR || '/nonexistent', 'nas-pause'));
let finished = new WeakMap(); // event -> the index state at which there was nothing to do for it
let worker = realWorker; let running = null; let stop = null; let photoTurn = false; let kinds = null;
/** only: the kinds of work to do, for tests. */
const setWorker = (fake, only) => { worker = fake || realWorker; kinds = only || null; running = null; stop = null; photoTurn = false; finished = new WeakMap(); };
const abort = () => stop?.abort();
/** Waits a moment until the running step has let go of the Synology. */
const quiet = (ms) => (running ? within(running, ms).catch(() => {}) : Promise.resolve());

/** Spread over the days, longer videos first; live pictures of photos with people count most. */
function ranked(videos) {
  const days = new Map();
  for (const v of [...videos].sort((a, b) => Math.min(b.duration || 0, 30) - Math.min(a.duration || 0, 30) || a.path.localeCompare(b.path))) {
    const key = `${v.live_of ? 'live' : 'clip'}|${v.day}`; if (!days.has(key)) days.set(key, []); days.get(key).push(v);
  }
  const out = [];
  for (let i = 0; out.length < videos.length; i++) for (const list of days.values()) if (list[i]) out.push(list[i]);
  return out;
}

/** Which video of an event is to be prepared next: (part, no) -> video or null. */
function clipFinder(index) {
  let ready; let full;
  return (part, no) => {
    if (!ready) { const have = cache.clipped(); ready = index.rows.filter((v) => have.has(v.path) && cache.get(v.path, v.size)); full = cache.full(); }
    if (full && no >= NEWEST) return null; // a full cache is only worth changing for new events
    const list = data.videosOf(part, index);
    const prepared = (v) => cache.get(v.path, v.size) || ready.some((x) => data.sameVideo(x, v));
    for (const [live, limit] of [[false, PER_PART - LIVE_PER_PART], [true, LIVE_PER_PART]]) {
      const same = list.filter((v) => !!v.live_of === live);
      if (same.filter(prepared).length >= limit) continue;
      const open = ranked(same).find((v) => !prepared(v) && !cache.failed(v.path) && (live || !(v.duration < 2)));
      if (open) return open;
    }
    return null;
  };
}

async function render(video, signal) {
  const job = crypto.randomBytes(8).toString('hex');
  try {
    // The size as it is now: the index keeps the one from when the album was first read.
    const origin = (await within(stamps([video.path]), 3000).catch(() => new Map())).get(video.path);
    const window = await send(origin ? { ...video, size: origin.size } : video, job, worker, signal);
    if (!window) { cache.fail(video.path); return { failed: true }; }
    const out = await worker.clip(job, { live: !!video.live_of, ...window }, signal);
    if (!out) { cache.fail(video.path); return { failed: true }; }
    const { video: clip, still, last, ...meta } = out;
    const bytes = (b) => b && Buffer.from(b, 'base64');
    cache.put(video.path, video.size, { clip: bytes(clip), still: bytes(still), last: bytes(last), meta: { ...meta, ...(origin ? { origin: [origin.size, origin.mtime] } : {}) } });
    return { rendered: true };
  } catch (e) {
    if (signal.aborted) return { aborted: true };
    if (typeof e.code === 'number') { cache.fail(video.path); return { failed: true }; } // the Synology's verdict on this file
    if (UNREACHED.includes(e.code)) throw e;
    // A file that hangs while the Synology otherwise answers is counted and the night goes on.
    const hung = /antwortet nicht|aborted/.test(e.message) || HUNG.includes(e.code);
    if (cache.attempt(video.path) || (hung && await answers())) return { failed: true };
    throw e;
  } finally { await worker.drop(job).catch(() => {}); }
}

/** Event by event, the newest first: its video headers, then its clips and pictures in turns. */
async function work(signal) {
  const does = (kind) => !kinds || kinds.includes(kind);
  await recheck().catch(() => {});
  const parts = shows.everything();
  const index = data.snapshot(); // filter and videos are read once per step, and only if an event is still open
  try {
    const stand = night.standOf(index);
    const find = does('clip') ? clipFinder(index) : () => null;
    let unread; let failed = null;
    for (const [no, part] of parts.entries()) {
      if (finished.get(part) === stand) continue;
      await night.breathe();
      if (signal.aborted) return { aborted: true };
      // Read one after the other, with air in between: together they would hold the process too long.
      void index.allowed; await night.breathe();
      void index.rows; await night.breathe();
      if (does('headers') && !failed) {
        // Headers that cannot be read must not keep clips and pictures from being made.
        try { unread ||= night.unreadAlbums(index); const read = await night.headers(part, unread, signal); if (read) return read; } catch (e) { failed = e; }
      }
      const clip = async () => { const video = find(part, no); return video ? render(video, signal) : null; };
      const photos = async () => (does('photos') ? night.photos(part, no, index, signal) : null);
      for (const job of photoTurn ? [photos, clip] : [clip, photos]) {
        const result = await job();
        if (result) { photoTurn = !photoTurn; return result; }
      }
      if (!failed) finished.set(part, stand);
    }
    if (failed) throw failed;
    return { done: true };
  } finally { index.close(); }
}

/** One step. A long cut keeps running and the next calls report { working } until it is done. */
async function prepare(wait = ANSWER_AFTER_MS) {
  if (paused()) return { paused: true };
  if (!running) {
    if (!cache.room()) return { paused: true };
    stop = new AbortController();
    const current = work(stop.signal).then((result) => ({ result }), (error) => ({ error }));
    running = current;
  }
  const current = running; let timer;
  const out = await Promise.race([current, new Promise((r) => { timer = setTimeout(() => r(null), wait); })]);
  clearTimeout(timer);
  if (!out) return { working: true };
  if (running === current) running = null;
  if (out.error) throw out.error;
  return out.result;
}

module.exports = { prepare, abort, quiet, setWorker };
