'use strict';
/**
 * The state of work that may take longer than a request: sending and the address check. Kept in memory only: an id that is not
 * known any more means the app was restarted in between ("lost"), and the page says so.
 */
const crypto = require('crypto');

const limits = { waitMs: 5000 }; // how long a request waits before it answers "checking"
const runs = new Map();
let latest = { phase: 'idle' };

/** → { id, set(state) } */
function open(state) {
  const id = crypto.randomUUID();
  const set = (next) => { latest = { ...next, run: id }; runs.set(id, latest); };
  set(state);
  for (const old of [...runs.keys()].slice(0, -50)) runs.delete(old);
  return { id, set };
}
const status = (id) => (id ? runs.get(String(id)) || { phase: 'lost' } : latest);
const failure = (e, message) => ({ phase: 'failed', error: e.status ? e.message : message, code: e.code, missing_cents: e.missing_cents, channels: e.channels });

/** Waits for the work up to the limit: → true when it is still running. A quick failure is thrown. */
async function slow(work) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(true), limits.waitMs); });
  try { return await Promise.race([work.then(() => false), late]); } finally { clearTimeout(timer); }
}

module.exports = { open, status, slow, failure, limits };
