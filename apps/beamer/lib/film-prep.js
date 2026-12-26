'use strict';
/** Night work for the memory films, 22 to 6 o'clock: one clip at a time, never during a show. */
const gateway = require('./gateway');
const photoStream = require('./photo-stream');
const filmStream = require('./film-stream');

const START_HOUR = 22; const END_HOUR = 6;
const WORKING_MS = 10_000; const BETWEEN_MS = 120_000; const IDLE_MS = 300_000; const ERROR_MS = 600_000; const FINISHED_MS = 2 * 3600_000; const LIGHT_MS = 30_000; const SHOW_QUIET_MS = 180_000;

const inWindow = (hour) => hour >= START_HOUR || hour < END_HOUR;
let working = false;
const isWorking = () => working;

/** One round; returns how long to wait before the next. */
async function round(hour) {
  const quiet = Date.now() - Math.max(photoStream.lastActive(), filmStream.lastActive()) >= SHOW_QUIET_MS;
  // A running cut is followed to its end, also past the window.
  if (!working && (!inWindow(hour) || !quiet)) return IDLE_MS;
  try {
    const result = JSON.parse(await gateway.call('photos_film_prepare'));
    working = !!result.working;
    if (working) return WORKING_MS;
    if (result.paused) return IDLE_MS;
    // The pause leaves the night to the face index as well.
    if (result.done) return FINISHED_MS;
    return result.photos !== undefined || result.headers !== undefined ? LIGHT_MS : BETWEEN_MS;
  } catch (e) { working = false; console.error(`[film] ${e.message}`); return ERROR_MS; }
}

module.exports = { round, inWindow, isWorking };
