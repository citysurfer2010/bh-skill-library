'use strict';
/** How many pictures a night really manages, so that the remaining nights are measured and not guessed. */
const store = require('./store.js');

const HALF_DAY_MS = 12 * 3600_000; const FIRST_GUESS = 1000;
const START_HOUR = 23; const END_HOUR = 7; // the window of apps/beamer/lib/face-indexer.js
const hourOf = (now) => Number(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).find((p) => p.type === 'hour').value);
const running = (now) => hourOf(now) >= START_HOUR || hourOf(now) < END_HOUR;
/** One night runs over midnight, so it is named after the day it began. */
const nightOf = (now) => new Date(now - HALF_DAY_MS).toISOString().slice(0, 10);
const read = () => { try { return JSON.parse(store.getMeta('topicPace')) || {}; } catch { return {}; } };

function count(now = Date.now()) {
  const p = read(); const night = nightOf(now);
  store.setMeta('topicPace', JSON.stringify(p.night === night ? { ...p, n: p.n + 1 } : { night, n: 1, last: p.n || null }));
}

/** The last finished night counts; the one still running only when it is already better. */
function nightsLeft(open, now = Date.now()) {
  const p = read();
  const unfinished = p.night === nightOf(now) && running(now);
  return Math.ceil(open / (unfinished ? Math.max(p.last || FIRST_GUESS, p.n) : p.n || FIRST_GUESS));
}

module.exports = { count, nightsLeft, nightOf };
