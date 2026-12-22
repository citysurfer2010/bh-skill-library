'use strict';
/** "Bank (view only)": the switch, the two-step login with approval in the banking app, one at a time. */
process.env.BH_KEYS_POLL_MS = '30';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

test('the switch is off by default and stays when a change does not name it', async () => {
  const p = await make({ username: 'schalter' });
  assert.equal(p.bank, false);
  assert.equal((await (await change(p.id, { username: 'schalter', bank: true })).json()).bank, true);
  assert.equal((await (await change(p.id, { username: 'schalter' })).json()).bank, true);
  assert.equal((await (await change(p.id, { username: 'schalter', bank: false })).json()).bank, false);
  assert.equal((await bankEntry('neu')).bank, true);
});

test('normal entry: no await_approval, order version 1, as before', async () => {
  reset(); calls.length = 0;
  const p = await make({ username: 'normal' });
  says({ state: 'logged_in', sent: true });
  await login(p.id);
  assert.deepEqual(Object.keys(calls[0].args), ['sealed']);
  const plain = open(calls[0].args.sealed);
  assert.deepEqual([plain.v, plain.kind], [1, undefined]);
});

test('bank: version 2 order, awaiting_approval at once, then logged_in with the session once', async () => {
  reset(); calls.length = 0;
  const p = await bankEntry('freigabe');
  const state = bank();
  const first = await (await login(p.id, { purpose: 'Daueraufträge ansehen' })).json();
  assert.deepEqual(Object.keys(first), ['state', 'attempt', 'waitSeconds']);
  assert.equal(first.state, 'awaiting_approval'); assert.equal(first.waitSeconds, 180);
  assert.notEqual(first.attempt, WAITING.pending, 'the id of the browser stays inside');
  assert.deepEqual(Object.keys(calls[0].args), ['sealed', 'await_approval']);
  assert.equal(calls[0].args.await_approval, true);
  const plain = open(calls[0].args.sealed);
  assert.deepEqual([plain.v, plain.kind], [2, 'bank']);
  assert.deepEqual(await (await ask(p.id, first.attempt)).json(), { state: 'awaiting_approval' });
  let line = await lastLog();
  assert.deepEqual([line.purpose, line.result, line.code], ['Daueraufträge ansehen', 'open', 'open']);
  // Only the app and person that started it.
  assert.equal((await ask(p.id, first.attempt, appHeaders('anna@beispiel.de'))).status, 404);
  assert.equal((await ask(p.id, first.attempt, appHeaders(me, { 'x-app-name': 'fremd' }))).status, 404);
  assert.equal((await ask(p.id + 1, first.attempt)).status, 404);
  state.end = { state: 'logged_in', sent: true, session: 'sitzung-1' };
  assert.deepEqual(await ended(p.id, first.attempt), { state: 'logged_in', session: 'sitzung-1' });
  assert.equal((await ask(p.id, first.attempt)).status, 404, 'handed out once');
  assert.deepEqual([...new Set(calls.slice(1).map((c) => `${c.name} ${Object.keys(c.args)}`))], ['browser_login pending']);
  line = await lastLog();
  assert.deepEqual([line.result, line.code], ['logged_in', 'ok']);
  assert.equal((await one(p.id)).locked, false);
  assert.ok(!JSON.stringify(await (await call('/api/log', { as: me })).json()).includes('sitzung-1'));
  assert.ok(!printed.join('\n').includes('sitzung-1'));
});

test('approval_timeout locks no password, but the usual gap holds', async () => {
  reset();
  const p = await bankEntry('zeit');
  const state = bank();
  state.end = { state: 'approval_timeout', sent: true };
  const first = await (await login(p.id)).json();
  assert.deepEqual(await ended(p.id, first.attempt), { state: 'approval_timeout' });
  assert.equal((await one(p.id)).locked, false);
  assert.deepEqual([(await lastLog()).result, (await lastLog()).code], ['approval_timeout', 'approval_timeout']);
  assert.equal((await (await released(p.id)).json()).code, 'too_soon');
  later();
  const next = await (await released(p.id)).json();
  assert.equal(next.state, 'awaiting_approval');
  await ended(p.id, next.attempt); // the next test starts with no bank login running
});

test('one bank login at a time per person; other entries are not held up', async () => {
  reset();
  const a = await bankEntry('eins'); const b = await bankEntry('zwei'); const plain = await make({ username: 'daneben' });
  const state = bank();
  const first = await (await login(a.id)).json();
  const second = await login(b.id);
  assert.equal(second.status, 409); assert.equal((await second.json()).code, 'bank_busy');
  assert.equal((await login(plain.id)).status, 200);
  state.end = { state: 'blocked', reason: 'device_choice', sent: true };
  assert.deepEqual(await ended(a.id, first.attempt), { state: 'blocked' });
  assert.equal((await one(a.id)).lock_code, 'unclear', 'blocked after sending locks as for every portal');
  assert.equal((await login(b.id)).status, 200);
  // Let the last one end before the next test changes the stand-in.
  await sleep(100);
});

test('a lost answer while waiting keeps the password locked', async () => {
  reset();
  const p = await bankEntry('weg');
  answers(() => { if (calls.at(-1).args.pending) throw new Error('weg'); return JSON.stringify({ ...WAITING, waitSeconds: -44.8 }); });
  const first = await (await login(p.id)).json();
  assert.deepEqual(await ended(p.id, first.attempt), { state: 'failed' });
  assert.equal((await lastLog()).code, 'gateway_unavailable');
  assert.equal((await one(p.id)).lock_code, 'unclear');
});

test('a normal entry never follows a pending login', async () => {
  reset();
  const p = await make({ username: 'kein-bank' });
  says(WAITING);
  assert.deepEqual(await (await login(p.id)).json(), { state: 'failed' });
  assert.equal((await lastLog()).code, 'bad_answer');
});

test('the form has the switch with its sentence', () => {
  const form = fs.readFileSync(path.join(__dirname, '../public/components/portal-form.js'), 'utf8');
  assert.ok(form.includes('Bank (nur ansehen)'));
  assert.ok(form.includes('Du bestätigst jede Anmeldung in deiner Banking-App. Nur ansehen, keine Aufträge.'));
  const home = fs.readFileSync(path.join(__dirname, '../public/components/pages/home-page.js'), 'utf8');
  assert.ok(home.includes('Eine Anmeldung erlauben'));
  assert.ok(home.includes('Gleich am Handy bestätigen. Es wird nur angesehen.'));
});
