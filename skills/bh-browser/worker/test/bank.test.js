'use strict';
/** "Bank (view only)": waiting for the approval in the app, and the strict read-only session. Fake bank only. */
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, { APPROVAL_WAIT_MS: '6000', BANK_SESSION_MS: '600000' });
const { setup, opts, pool, SECRET, USER } = require('./site/app');
const { seal, order, KEY } = require('./site/seal');
const bank = require('./site/bank');
const rules = require('../lib/bank');

let env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sealed = (v, over = {}) => seal(order({ v: 2, kind: 'bank', origin: env.portal.origin, url: env.portal.url(`/bank/${v}/login`), username: USER, password: SECRET, ...over }), KEY);
const start = (v, body = {}, over) => env.call('/login', { sealed: sealed(v, over), await_approval: true, ...body });
const strip = ({ status, ...r }) => r;
/** Polls like BH Keys does until the login has ended. */
async function finish(first, user) {
  let r = first;
  const end = Date.now() + 20_000;
  while (r.state === 'awaiting_approval' && Date.now() < end) { await sleep(300); r = await env.call('/login', { pending: first.pending }, user); }
  return strip(r);
}
const fresh = async (approveAfter) => { await pool.closeAll(); env.reset(); env.portal.state.approveAfter = approveAfter; };
const hits = () => env.portal.state.requests.filter((r) => bank.FORBIDDEN.test(r.url));
const gone = () => assert.equal(pool.existing('p:anna'), null);

test('setup', opts, async () => { env = await setup(); });

test('approval after some seconds: starts as awaiting_approval, ends logged_in', opts, async () => {
  await fresh(2500);
  const t0 = Date.now();
  const first = await start('app');
  assert.equal(first.state, 'awaiting_approval', JSON.stringify(first));
  assert.match(first.pending, /^[\w-]{32}$/); assert.equal(first.sent, true); assert.equal(first.waitSeconds, 6);
  assert.ok(Date.now() - t0 < 5000, 'the start does not wait for the person');
  // Nothing is open to anybody while waiting, and no second login.
  assert.equal((await env.call('/read', { session: first.pending })).status, 409);
  assert.equal((await start('app')).reason, 'busy');
  assert.equal((await env.call('/login', { pending: first.pending }, 'berta')).status, 409);
  const done = await finish(first);
  assert.equal(done.state, 'logged_in', JSON.stringify(done)); assert.match(done.session, /^[\w-]{32}$/);
  // The service only waited: one password, no click on anything.
  assert.equal(env.posts().filter((r) => r.url.endsWith('/login')).length, 1);
  assert.deepEqual([...new Set(env.posts().map((r) => r.url))].sort(), ['/bank/app/login', '/bank/app/status']);
});

test('pushTAN wording and a sign-in without approval', opts, async () => {
  await fresh(1000);
  assert.equal((await finish(await start('pushtan'))).state, 'logged_in');
  await fresh();
  const direct = await start('direct');
  assert.equal(direct.state, 'logged_in', JSON.stringify(direct));
});

test('never approved or declined: approval_timeout, no page is left', opts, async () => {
  for (const v of ['never', 'denied']) {
    await fresh(500);
    const first = await start(v);
    assert.equal(first.state, 'awaiting_approval', v);
    assert.deepEqual(await finish(first), { state: 'approval_timeout', sent: true }, v);
    gone();
    assert.equal(hits().length, 0, v);
  }
});

test('code field, QR code, captcha and choice of a device: blocked, nothing is entered or chosen', opts, async () => {
  for (const [v, reason] of [['tan', 'code'], ['app-or-code', 'code'], ['qr', 'qr'], ['captcha', 'captcha'], ['choose', 'device_choice']]) {
    await fresh();
    assert.deepEqual(strip(await start(v)), { state: 'blocked', reason, sent: true }, v);
    gone();
    assert.equal(env.posts().length, 1, `${v}: only the password`);
  }
});

test('wrong password: one attempt, no waiting', opts, async () => {
  await fresh();
  assert.deepEqual(strip(await start('app', {}, { password: `${SECRET}-falsch` })), { state: 'failed', reason: 'wrong_password', sent: true });
  assert.equal(env.posts().length, 1); gone();
});

test('a PIN refused after the request for the approval is a wrong password, not a timeout', opts, async () => {
  await fresh(700);
  const first = await start('late-pin');
  assert.equal(first.state, 'awaiting_approval', JSON.stringify(first));
  assert.deepEqual(await finish(first), { state: 'failed', reason: 'wrong_password', sent: true });
  gone();
});

test('without await_approval a bank login never waits; a normal login never waits either', opts, async () => {
  await fresh();
  assert.deepEqual(strip(await start('app', { await_approval: false })), { state: 'blocked', reason: 'approval', sent: true });
  await fresh();
  const plain = await start('app', {}, { v: 1, kind: undefined });
  assert.notEqual(plain.state, 'awaiting_approval');
});

test('a bank order is version 2: anything else is refused without a request', opts, async () => {
  await fresh();
  for (const over of [{ v: 2, kind: undefined }, { v: 2, kind: 'other' }, { v: 1, kind: 'bank' }, { v: 3 }]) assert.equal((await start('app', {}, over)).reason, 'invalid_seal', JSON.stringify(over));
  assert.equal(env.portal.state.requests.length, 0);
});

let session;
const at = (route, body = {}) => env.call(route, { session, ...body });
const home = async () => { const p = await at('/open', { url: env.portal.url('/bank/home') }); assert.equal(p.title, 'Finanzstatus', JSON.stringify(p)); return p; };
const refOf = (p, text) => [...p.buttons, ...(p.links || [])].find((b) => b.text === text)?.ref;
/** The page's own script runs, whatever the click rules say: what is tested here is the request guard. */
const inPage = async (text) => { await pool.existing('p:anna').page.getByText(text, { exact: true }).first().evaluate((el) => el.click()); await sleep(500); return at('/read'); };
/** Clicks by label and returns what the page wrote afterwards. */
const press = async (text) => { const p = await home(); const ref = refOf(p, text); assert.ok(ref, `no element "${text}"`); const r = await at('/click', { ref }); await sleep(500); return { r, after: await at('/read') }; };

test('read only: the standing orders can be read and unfolded', opts, async () => {
  await fresh();
  const r = await start('direct'); session = r.session;
  assert.equal(r.state, 'logged_in', JSON.stringify(r));
  const list = await press('Daueraufträge');
  assert.equal(list.r.title, 'Daueraufträge'); assert.ok(list.r.text.includes(bank.STANDING));
  const row = await at('/click', { ref: refOf(list.r, 'Details') });
  assert.equal(row.status, 200, JSON.stringify(row)); assert.ok(row.text.includes('01.01.2027'), row.text);
  await home();
  const api = await inPage('Liste anzeigen');
  assert.ok(api.text.includes('"items"'), 'a reading POST works');
  assert.equal((await at('/screenshot')).mime, 'image/png');
});

test('locked buttons and links are refused and never reach the bank', opts, async () => {
  env.reset();
  const p = await home();
  for (const text of [...bank.LOCKED_BUTTONS, ...bank.LOCKED_LINKS.map((l) => l[0]), 'Umsätze anzeigen', 'Löschen', 'Konto Details']) {
    const ref = text === 'Finanzstatus' ? (p.links || []).find((l) => l.text === text)?.ref : refOf(p, text); assert.ok(ref, `no element "${text}"`);
    const r = await at('/click', { ref });
    assert.equal(r.status, 409, `${text}: ${JSON.stringify(r)}`); assert.equal(r.code, 'submit', text);
  }
  assert.deepEqual(hits().map((r) => r.url), []);
});

test('a row is pressed itself, not a button that lies in its middle', opts, async () => {
  env.reset();
  const ref = refOf(await home(), 'Mehr anzeigen'); assert.ok(ref, 'the row is listed');
  const r = await at('/click', { ref });
  await sleep(300);
  assert.equal(r.title, 'Zeile offen', JSON.stringify(r));
  assert.deepEqual(hits().map((x) => x.url), []);
});

test('no fields, no submit, no upload, no download, no other addresses', opts, async () => {
  env.reset();
  const p = await home();
  for (const [route, body] of [['/fill', { fields: [{ label: 'Suche', value: 'x' }] }], ['/submit', { ref: refOf(p, 'Überweisen') }], ['/upload', { ref: 'f1', filename: 'a.pdf', base64: 'eA==' }], ['/download', { url: env.portal.url('/bank/turnover') }]]) {
    assert.equal((await at(route, body)).status, 409, route);
  }
  for (const u of ['/bank/transfer/new', '/bank/dauerauftrag/loeschen?id=1', '/bank/dauerauftrag/%C3%A4ndern', '/bank/settings', '/bank/kontakt/aendern', '/bank/tan/start', '/bank/orders/createStandingOrder', '/bank/x?action=delete']) {
    const r = await at('/open', { url: env.portal.url(u) });
    assert.equal(r.status, 400, u);
  }
  assert.equal((await at('/open', { url: env.foreign.url('/landing') })).status, 400);
  assert.deepEqual(env.portal.state.requests.filter((r) => r.url !== '/bank/home' && r.url !== '/favicon.ico').map((r) => r.url), []);
});

test('requests of the page: only reading POSTs, never PUT, PATCH, DELETE, a beacon or a locked address', opts, async () => {
  env.reset();
  for (const text of ['Konto Details', 'Konto Übersicht', 'Konten anzeigen', 'Umsatz Details', 'Konto anzeigen', 'Konto öffnen', 'Konto ansehen']) {
    await home();
    const after = await inPage(text);
    assert.ok(after.text.includes('gesperrt'), `${text}: ${after.text.slice(-200)}`);
  }
  await home();
  await inPage('Übersicht laden anzeigen');
  assert.deepEqual(hits().map((r) => `${r.method} ${r.url}`), []);
  assert.ok((await at('/read')).blockedRequests.length, 'the refused calls are named');
});

test('a chain of redirects never ends at a locked address', opts, async () => {
  env.reset();
  await home();
  await inPage('Übersicht ansehen');
  await sleep(300);
  await at('/open', { url: env.portal.url('/bank/hop') });
  assert.deepEqual(hits().map((r) => r.url), []);
});

test('what a control hides in long labels, pictures and scripts locks it', opts, async () => {
  env.reset();
  await at('/open', { url: env.portal.url('/bank/sneaky') });
  const p = await at('/read');
  const all = [...p.buttons, ...(p.links || [])].filter((b) => /^(Details|Zurück)/.test(b.text));
  assert.ok(all.length >= bank.SNEAKY.length, JSON.stringify(all));
  for (const b of all) { const r = await at('/click', { ref: b.ref }); assert.equal(r.code, 'submit', `${b.ref} ${b.text}: ${JSON.stringify(r).slice(0, 200)}`); }
  await sleep(300);
  assert.deepEqual(hits().map((r) => r.url), []);
});

test('no way around the request guard: shared worker, worker, frame, prerender', opts, async () => {
  env.reset();
  await at('/open', { url: env.portal.url('/bank/workers') });
  await sleep(2500);
  // Leaving the page is when unload requests go out.
  await at('/open', { url: env.portal.url('/bank/turnover') });
  await sleep(1000);
  assert.deepEqual(hits().map((r) => `${r.method} ${r.url}`), []);
});

test('signing out in a call of the page is let through, only then', opts, async () => {
  await at('/open', { url: env.portal.url('/bank/single') }); env.reset();
  await at('/click', { ref: refOf(await at('/read'), 'Details') });
  await sleep(500);
  assert.ok(!env.portal.state.requests.some((r) => r.url === '/banking/api/session/revoke'), 'refused outside of signing out');
  const closed = await at('/close');
  assert.deepEqual([closed.closed, closed.signedOut], [true, true], JSON.stringify(closed));
  assert.ok(env.portal.state.requests.some((r) => r.url === '/banking/api/session/revoke'));
  gone();
});

test('signing out that does nothing or hangs: said so, and the page is dropped anyway', opts, async () => {
  for (const path of ['/bank/deaf', '/bank/stuck']) {
    await fresh();
    const r = await start('direct'); session = r.session;
    await at('/open', { url: env.portal.url(path) });
    const t0 = Date.now();
    const closed = await at('/close');
    assert.deepEqual([closed.closed, closed.signedOut], [true, false], `${path} ${JSON.stringify(closed)}`);
    assert.ok(Date.now() - t0 < 9000, `${path} took ${Date.now() - t0} ms`);
    gone();
  }
  await fresh();
  session = (await start('direct')).session;
});

test('close signs out at the bank and drops the page', opts, async () => {
  await home(); env.reset();
  const closed = await at('/close');
  assert.deepEqual([closed.closed, closed.signedOut], [true, true], JSON.stringify(closed));
  assert.ok(env.portal.state.requests.some((r) => r.url === '/banking/logout'), 'signed out');
  assert.equal((await at('/read')).status, 409); gone();
});

test('signing out is not a button of the session: only close does it, and only with a control one can see', opts, async () => {
  await fresh();
  session = (await start('direct')).session;
  env.reset();
  const p = await home();
  const link = (p.links || []).find((l) => l.text === 'Abmelden');
  assert.equal((await at('/click', { ref: link.ref })).code, 'submit');
  await at('/open', { url: env.portal.url('/banking/logout') });
  assert.ok(!env.portal.state.requests.some((r) => r.url === '/banking/logout'), 'not even as an address');
  assert.equal((await at('/open', { url: env.portal.url('/bank/two-buttons') })).title, 'Zwei Knöpfe');
  const closed = await at('/close');
  assert.deepEqual([closed.closed, closed.signedOut], [true, true], JSON.stringify(closed));
  assert.deepEqual(hits().map((r) => r.url), []);
});

test('a long page is read in parts of 15000 characters', opts, async () => {
  await fresh();
  session = (await start('direct')).session;
  const first = await at('/open', { url: env.portal.url('/bank/long') });
  assert.equal(first.text.length, 15_000); assert.ok(first.text.includes('MARKE-EINS') && !first.text.includes('MARKE-ZWEI'));
  const next = await at('/read', { offset: 15_000 });
  assert.ok(next.text.includes('MARKE-ZWEI') && !next.text.includes('MARKE-EINS'));
  assert.equal(next.textLength, first.textLength);
  assert.equal((await at('/read', { offset: first.textLength })).text, '');
  for (const offset of [-1, 1.5, '100']) assert.equal((await at('/read', { offset })).code, 'input', String(offset));
});

test('before the service stops, open bank sessions are signed out, within 5 seconds', opts, async () => {
  await fresh();
  session = (await start('direct')).session;
  env.reset();
  await pool.closeBankSessions();
  assert.ok(env.portal.state.requests.some((r) => r.url === '/banking/logout'), 'signed out'); gone();
  await fresh();
  session = (await start('direct')).session;
  await at('/open', { url: env.portal.url('/bank/stuck') });
  const t0 = Date.now();
  await pool.closeBankSessions();
  assert.ok(Date.now() - t0 < 7000, `${Date.now() - t0} ms`);
});

test('a bank session lives at most as long as set, never more than 10 minutes', opts, async () => {
  assert.equal(rules.lifetimeMs({}), 600_000);
  assert.equal(rules.lifetimeMs({ BANK_SESSION_MS: '3600000' }), 600_000);
  await fresh();
  process.env.BANK_SESSION_MS = '2500';
  const r = await start('direct'); session = r.session;
  assert.equal(r.state, 'logged_in');
  env.reset();
  assert.equal((await at('/read')).status, 200);
  await sleep(4000);
  assert.equal((await at('/read')).status, 409); gone();
  assert.ok(env.portal.state.requests.some((x) => x.url === '/banking/logout'));
});

test('the log has states only: no password, no page text', opts, async () => {
  const all = env.logs.join('\n');
  assert.match(all, /login eintrag-1 approval_timeout/);
  for (const s of [SECRET, 'Mustermann', 'Dauerauftrag', '/bank/']) assert.ok(!all.includes(s), s);
});

test('teardown', opts, async () => { await env.close(); });
