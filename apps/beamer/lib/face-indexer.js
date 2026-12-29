'use strict';
/** Drives the night work: the local face index one step at a time, and the film clips. Pauses while a show is running. */
const gateway = require('./gateway');
const photoStream = require('./photo-stream');
const filmStream = require('./film-stream');
const filmPrep = require('./film-prep');

const START_HOUR = 23; const END_HOUR = 7;
const STEP_GAP_MS = 5000; const BATCH_MS = 20_000; const IDLE_MS = 300_000; const ERROR_MS = 60_000; const FINISHED_MS = 6 * 3600_000; const SLIDESHOW_QUIET_MS = 120_000;

const berlinHour = (d = new Date()) => Number(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).find((p) => p.type === 'hour').value);
const inWindow = (hour) => hour >= START_HOUR || hour < END_HOUR;

const showing = () => Date.now() - Math.max(photoStream.lastActive(), filmStream.lastActive()) < SLIDESHOW_QUIET_MS;

/** One round; returns how long to wait before the next. Sorting a picture is quick, so several follow each other. */
async function round(now = new Date()) {
  if (!inWindow(berlinHour(now)) || showing()) return IDLE_MS;
  try {
    const until = Date.now() + BATCH_MS;
    let result;
    do result = JSON.parse(await gateway.call('faces_index_step')); while ((result.topic || result.places) && Date.now() < until && !showing());
    if (result.paused) return IDLE_MS;
    return result.done ? FINISHED_MS : STEP_GAP_MS;
  } catch (e) { console.error(`[gesichter] ${e.message}`); return ERROR_MS; }
}

let filmDue = 0; let indexDue = 0;
/** The night's one queue for the Synology: film clips and face index take turns, never at the same time. Returns the pause. */
async function turn(now = new Date()) {
  if (Date.now() >= filmDue) filmDue = Date.now() + await filmPrep.round(berlinHour(now));
  if (filmPrep.isWorking()) return Math.max(1000, filmDue - Date.now());
  if (Date.now() >= indexDue) indexDue = Date.now() + await round(now);
  return Math.max(1000, Math.min(filmDue, indexDue) - Date.now());
}
const resetTurns = () => { filmDue = 0; indexDue = 0; };

function start() {
  const loop = async () => { setTimeout(loop, await turn()); };
  loop();
}

module.exports = { start, turn, resetTurns, round, inWindow, berlinHour };
