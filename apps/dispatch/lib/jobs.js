'use strict';
/**
 * Every 30 minutes: letters under way, archives still open, cases still to be told, days of receipt still to be entered (an
 * ordinary letter reaches its day three days after sending; archive.after → receipt-entry.js). Nothing here ever sends.
 */
const tracking = require('./tracking');
const archive = require('./archive');

async function tick() {
  await tracking.refresh().catch((e) => console.error('[dispatch] Status:', e.message));
  await archive.catchUp().catch((e) => console.error('[dispatch] Archiv:', e.message));
}

function start() {
  require('./send').recover();
  setTimeout(tick, 20_000).unref();
  setInterval(tick, 30 * 60_000).unref();
}

module.exports = { start, tick };
