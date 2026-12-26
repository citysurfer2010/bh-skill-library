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

// Not reached at all: no fault of the video, so no attempt is counted.
const UNREACHED = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOSPC', 'BUSY'];
const PER_PART = 10; const LIVE_PER_PART = 4; const NEWEST = 5; const ANSWER_AFTER_MS = 40_000;

const paused = () => fs.existsSync(path.join(process.env.BH_FAMILY_DIR || '/nonexistent', 'nas-pause'));
let worker = realWorker; let running = null; let stop = null;
const setWorker = (fake) => { worker = fake || realWorker; running = null; stop = null; };
const abort = () => stop?.abort();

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

/** The next video to prepare, or null. */
function next() {
  const parts = shows.everything();
  const videosOf = data.videosOfParts(parts);
  const full = cache.full();
  const ready = parts.flatMap(videosOf).filter((v) => cache.get(v.path, v.size));
  const prepared = (v) => cache.get(v.path, v.size) || ready.some((x) => data.sameVideo(x, v));
  for (const [no, part] of parts.entries()) {
    if (full && no >= NEWEST) return null; // a full cache is only worth changing for new events
    const list = videosOf(part);
    for (const [live, limit] of [[false, PER_PART - LIVE_PER_PART], [true, LIVE_PER_PART]]) {
      const same = list.filter((v) => !!v.live_of === live);
      if (same.filter(prepared).length >= limit) continue;
      const open = ranked(same).find((v) => !prepared(v) && !cache.failed(v.path) && (live || !(v.duration < 2)));
      if (open) return open;
    }
  }
  return null;
}

async function render(video, signal) {
  const job = crypto.randomBytes(8).toString('hex');
  try {
    const window = await send(video, job, worker, signal);
    if (!window) { cache.fail(video.path); return { failed: true }; }
    const out = await worker.clip(job, { live: !!video.live_of, ...window }, signal);
    if (!out) { cache.fail(video.path); return { failed: true }; }
    const { video: clip, still, last, ...meta } = out;
    const bytes = (b) => b && Buffer.from(b, 'base64');
    cache.put(video.path, video.size, { clip: bytes(clip), still: bytes(still), last: bytes(last), meta });
    return { rendered: true };
  } catch (e) {
    if (signal.aborted) return { aborted: true };
    if (typeof e.code === 'number') { cache.fail(video.path); return { failed: true }; } // the Synology's verdict on this file
    if (!UNREACHED.includes(e.code) && cache.attempt(video.path)) return { failed: true };
    throw e;
  } finally { await worker.drop(job).catch(() => {}); }
}

/** One step. A long cut keeps running and the next calls report { working } until it is done. */
async function prepare(wait = ANSWER_AFTER_MS) {
  if (paused()) return { paused: true };
  if (!running) {
    if (!cache.room()) return { paused: true };
    const video = next();
    if (!video) return { done: true };
    stop = new AbortController();
    const current = render(video, stop.signal).then((result) => ({ result }), (error) => ({ error }));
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

module.exports = { prepare, abort, next, setWorker };
