'use strict';
/**
 * Follows a bank login that waits for the approval in the banking app, so that it ends (locks, log) even if the caller
 * never asks again. Kept in memory only, the session too; a restart leaves the attempt "open" and the password locked.
 */
const crypto = require('crypto');
const vault = require('./vault');

const POLL_MS = () => Number(process.env.BH_KEYS_POLL_MS || 3000);
const GRACE_S = 45; // on top of the browser's own limit
const KEEP_MS = 2 * 60_000;
const tickets = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ask() → null while waiting, else the final answer; end(answer | null) → what the caller gets. → ticket id */
function follow({ owner, app, entryId, waitSeconds, ask, end }) {
  const id = crypto.randomBytes(18).toString('base64url');
  const ticket = { owner, app, entryId, out: null };
  tickets.set(id, ticket);
  const until = Date.now() + (waitSeconds + GRACE_S) * 1000;
  (async () => {
    let answer = null;
    while (!answer && Date.now() < until) {
      await sleep(POLL_MS());
      try { answer = await ask(); } catch { /* asked again until the time is up */ }
    }
    ticket.out = end(answer);
  })().catch(() => { ticket.out = { state: 'failed' }; })
    .finally(() => { setTimeout(() => tickets.delete(id), KEEP_MS).unref?.(); });
  return id;
}

/** Only the app and person that started it; the result (with the session) is handed out once. */
function status(caller, entryId, id) {
  const t = tickets.get(String(id));
  if (!t || t.owner !== caller.email || t.app !== caller.app || String(t.entryId) !== String(entryId)) throw vault.fail('no_such_attempt', 'Diese Anmeldung gibt es nicht (mehr).', 404);
  if (!t.out) return { state: 'awaiting_approval' };
  tickets.delete(String(id));
  return t.out;
}

module.exports = { follow, status };
