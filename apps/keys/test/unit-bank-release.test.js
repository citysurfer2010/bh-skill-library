'use strict';
/** Bank entries: the owner's release per sign-in, the forced switch and the lock after two approvals not given. */
process.env.BH_KEYS_POLL_MS = '30';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { me, calls, printed, start, stop, answers, says, call, make, change, login, allow, BANK_URL, one, later, reset, lastLog, open, entry } = require('./login-stand-in');
const { appHeaders } = require('./helpers');

before(start);
after(stop);

const WAITING = { state: 'awaiting_approval', pending: 'p'.repeat(32), sent: true, waitSeconds: 180 };
const bankEntry = async (username, over = {}) => { const p = await make({ name: `Bank ${username}`, username, url: BANK_URL, bank: true, auto: false, ...over }); await allow(p.id); return p; };
/** The owner's release, then the sign-in. */
const released = async (id, body) => { await allow(id); return login(id, body); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The stand-in waits for the approval until told otherwise. */
function bank() {
  const state = { end: null };
  answers(() => {
    const { args } = calls.at(-1);
    if (args.pending) return JSON.stringify(state.end || { state: 'awaiting_approval', pending: WAITING.pending, sent: true });
    return JSON.stringify(args.await_approval ? WAITING : { state: 'logged_in', sent: true });
  });
  return state;
}
const ask = (id, attempt, headers = appHeaders(me)) => call(`/api/external/portals/${id}/login/${attempt}`, { headers });
async function ended(id, attempt) {
  for (let i = 0; i < 100; i++) { const r = await (await ask(id, attempt)).json(); if (r.state !== 'awaiting_approval') return r; await sleep(20); }
  throw new Error('no end');
}

test('two approvals in a row not given: the password is locked', async () => {
  reset();
  const p = await bankEntry('zweimal');
  const state = bank();
  const run = async (end) => {
    later(); state.end = end;
    const first = await (await released(p.id)).json();
    assert.equal(first.state, 'awaiting_approval', JSON.stringify(first));
    await ended(p.id, first.attempt);
    return one(p.id);
  };
  const timeout = { state: 'approval_timeout', sent: true };
  assert.equal((await run(timeout)).locked, false);
  assert.equal((await run({ state: 'logged_in', sent: true })).locked, false, 'a sign-in starts the count anew');
  assert.equal((await run(timeout)).locked, false);
  assert.equal((await run(timeout)).lock_code, 'approval_timeout');
  later();
  const refused = await released(p.id);
  assert.equal(refused.status, 409); assert.equal((await refused.json()).code, 'locked_approval');
  // Allowed again by the owner, the count starts at zero.
  await call(`/api/portals/${p.id}/unlock`, { method: 'POST', as: me, body: {} });
  assert.equal((await run(timeout)).locked, false);
});

test('a bank sign-in needs the release of the owner: once, for 10 minutes, and it is logged', async () => {
  reset(); calls.length = 0;
  const p = await make({ username: 'freigeben', url: BANK_URL, bank: true, auto: true });
  assert.equal(p.auto, false, 'automatic use cannot be chosen for a bank');
  bank().end = { state: 'logged_in', sent: true };
  const without = await login(p.id);
  assert.equal(without.status, 403); assert.equal((await without.json()).code, 'not_released');
  assert.equal(calls.length, 0);
  const released_ = await (await allow(p.id)).json();
  const left = Date.parse(released_.login_allowed_until) - Date.now();
  assert.ok(left > 9 * 60_000 && left <= 10 * 60_000, String(left));
  const line = await lastLog();
  assert.deepEqual([line.action, line.result, line.actor], ['allow_login', 'ok', me]);
  const first = await (await login(p.id)).json();
  assert.equal(first.state, 'awaiting_approval');
  assert.equal((await one(p.id)).login_allowed_until, '');
  await ended(p.id, first.attempt);
  later();
  assert.equal((await (await login(p.id)).json()).code, 'not_released', 'used once');
  await allow(p.id);
  require('../lib/db').getDb().prepare('UPDATE login_releases SET until = ?').run(new Date(Date.now() - 1000).toISOString());
  assert.equal((await (await login(p.id)).json()).code, 'not_released', 'run out');
  // Another app cannot set it, another person cannot either, and a normal entry has none.
  assert.equal((await call(`/api/portals/${p.id}/allow-login`, { method: 'POST', headers: appHeaders(me), body: {} })).status, 401);
  assert.equal((await call(`/api/external/portals/${p.id}/allow-login`, { method: 'POST', headers: appHeaders(me), body: {} })).status, 401);
  assert.equal((await one(p.id)).login_allowed_until, '');
  assert.equal((await allow(p.id, 'anna@beispiel.de')).status, 404);
  assert.equal((await allow((await make({ username: 'kein-bankeintrag' })).id)).status, 409);
  // A changed entry needs a new release.
  await allow(p.id);
  await change(p.id, { name: 'Neu', username: 'freigeben', url: BANK_URL, bank: true });
  assert.equal((await one(p.id)).login_allowed_until, '');
});

test('the switch is forced for a known bank address and for an address the owner has a bank entry for', async () => {
  reset(); calls.length = 0;
  for (const url of ['https://www.sparkasse-beispiel.de/login', 'https://banking.beispiel.de/', 'https://meine.volksbank-beispiel.de/', 'https://www.ing.de/app']) {
    const p = await make({ name: url, username: url, url, bank: false });
    assert.deepEqual([p.bank, p.bank_forced, p.auto], [true, true, false], url);
    assert.equal((await (await login(p.id)).json()).code, 'not_released', url);
  }
  const extra = await make({ username: 'weitere', origins: ['https://login.beispiel-bank.de'] });
  assert.equal(extra.bank_forced, true);
  const strict = await make({ username: 'streng', url: 'https://online.beispiel.de/a', bank: true });
  assert.equal(strict.bank_forced, false, 'its own switch can be taken back');
  const second = await make({ username: 'locker', url: 'https://www.online.beispiel.de/b', bank: false });
  assert.deepEqual([second.bank, second.bank_forced, second.auto], [true, true, false]);
  assert.equal((await (await login(second.id)).json()).code, 'not_released');
  await allow(second.id); bank().end = { state: 'logged_in', sent: true };
  const first = await (await login(second.id)).json();
  assert.equal(first.state, 'awaiting_approval');
  assert.deepEqual([open(calls[0].args.sealed).v, open(calls[0].args.sealed).kind], [2, 'bank']);
  await ended(second.id, first.attempt);
  assert.equal((await make({ username: 'portal', url: 'https://portal.beispiel.de/login' })).bank, false);
  const theirs = await (await call('/api/portals', { method: 'POST', as: 'anna@beispiel.de', body: entry({ url: 'https://online.beispiel.de/c' }) })).json();
  assert.equal(theirs.bank, false, 'only the own entries count');
});
