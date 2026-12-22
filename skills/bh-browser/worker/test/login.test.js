'use strict';
/** Sign-in against the local test portal with a real Chromium. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, opts, pool, SECRET } = require('./site/app');

let env;
const ok = { state: 'logged_in', sent: true };
const fail = (reason, sent = true, more = {}) => ({ state: 'failed', reason, sent, ...more });
const noPassword = (text, where) => { for (const n of [SECRET, encodeURIComponent(SECRET), 'Geh3im']) assert.ok(!text.includes(n), where); };
const untouched = () => { assert.equal(env.posts().length, 0); assert.equal(env.posts(env.foreign).length, 0); };
const clean = () => assert.equal(pool.existing('p:anna'), null);

test('setup', opts, async () => { env = await setup(); });

test('successful sign-in: a session id, links, and the password is nowhere', opts, async () => {
  env.reset();
  const { status, session, ...r } = await env.call('/login', { sealed: env.sealed('/login') });
  assert.deepEqual(r, ok); assert.match(session, /^[\w-]{32}$/); assert.equal(env.posts().length, 1);
  const page = await env.call('/read', { session });
  assert.equal(page.title, 'Mein Portal'); assert.ok(page.links.some((l) => l.text === 'Heizkostenabrechnung' && /\/doc\/abrechnung\.pdf$/.test(l.href)));
  assert.equal((await env.call('/screenshot', { session })).mime, 'image/png');
});

test('two-step sign-in: name first, then the password', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/two'), ok);
  assert.deepEqual(env.posts().map((p) => p.url), ['/two', '/two2']);
  assert.ok(!env.posts()[0].body.includes('password'));
});

test('wrong password: exactly one attempt, no page is left', opts, async () => {
  for (const p of ['/login', '/two', '/app']) {
    env.reset();
    assert.deepEqual(await env.login(p, { password: `${SECRET}-falsch` }), fail('wrong_password'), p);
    assert.equal(env.posts().filter((q) => q.url !== '/two').length, 1, p); clean();
  }
  env.reset();
  // The page's second send races with the answer to the first: either end is right, one POST is what counts.
  const raced = await env.login('/twice', { password: `${SECRET}-falsch` });
  assert.ok(['double_send', 'wrong_password'].includes(raced.reason), JSON.stringify(raced));
  assert.deepEqual(raced, fail(raced.reason));
  assert.equal(env.posts().length, 1, 'a second send by the page is dropped');
});

test('single page app: late mask, locked fields and a slow answer are waited for', opts, async () => {
  assert.deepEqual(await env.login('/app'), ok);
  assert.match((await env.read()).text, /Übersicht/);
  const start = Date.now();
  assert.deepEqual(await env.login('/app?delay=3000'), ok);
  assert.ok(Date.now() - start > 4000);
  assert.deepEqual(await env.login('/app?delay=3000', { password: 'falsch' }), fail('wrong_password'));
  assert.deepEqual(await env.login('/app?delay=9000'), fail('unknown')); clean();
});

test('success needs proof; refusals are named by answer and new text only', opts, async () => {
  for (const [name, reason] of [['locked', 'account_locked'], ['maintenance', 'portal_error'], ['limit', 'portal_error'], ['forbidden', 'wrong_password'], ['silent', 'unknown'], ['errorpage', 'unknown'], ['newsletter', 'unknown'], ['oldlogout', 'unknown']]) {
    env.reset();
    assert.deepEqual(await env.login(`/refuse/${name}`), fail(reason), name); assert.equal(env.posts().length, 1, name); clean();
  }
  assert.deepEqual(await env.login('/app?status=429'), fail('portal_error'));
  assert.deepEqual(await env.login('/app?status=503'), fail('portal_error'));
});

test('API host and CDN: only origins of the order get the password, scripts may come from elsewhere', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/app?api=other'), fail('origin_mismatch', false, { blockedHost: '127.0.0.1' }));
  assert.equal(env.posts(env.foreign).length, 0);
  assert.deepEqual(await env.login('/app?api=other', { origins: [env.foreign.origin] }), ok);
  assert.equal(env.posts(env.foreign).length, 1);
  env.reset();
  assert.deepEqual(await env.login('/cdn'), ok);
  assert.ok(env.foreign.state.requests.some((q) => q.url === '/helper.js'));
});

test('redirect or form target on another host: nothing is typed or sent', opts, async () => {
  for (const p of ['/moved', '/action-foreign']) {
    env.reset();
    assert.deepEqual(await env.login(p), fail('origin_mismatch', false, { blockedHost: '127.0.0.1' }), p);
    untouched();
  }
  env.reset();
  assert.equal((await env.login('/action-late')).reason, 'origin_mismatch');
  untouched();
});

test('the password never reaches another host: script, header, redirect after sending, repeated body', opts, async () => {
  for (const p of ['/leak-script', '/leak-basic', '/to-away', '/to-repeat']) {
    env.reset();
    const r = await env.login(p);
    assert.equal(r.state, 'failed', p); assert.match(r.reason, /origin_mismatch|insecure_form/, p);
    const seen = env.foreign.state.requests.map((q) => `${q.url}${q.body}${Buffer.from(String(q.headers.authorization || '').slice(6), 'base64')}`).join();
    assert.ok(!seen.includes('Geh3im'), p); assert.equal(env.posts(env.foreign).length, 0, p); clean();
  }
});

test('captcha and code are blocked, forms that are no login are left alone', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/captcha'), { state: 'blocked', reason: 'captcha', sent: false });
  assert.deepEqual(await env.login('/code-first'), { state: 'blocked', reason: 'code', sent: false });
  untouched();
  assert.deepEqual(await env.login('/sms'), { state: 'blocked', reason: 'code', sent: true });
  assert.deepEqual(env.posts().map((p) => p.url), ['/sms-code'], 'the code is left to the person');
  env.reset();
  for (const [p, reason] of [['/nothing', 'no_form'], ['/register', 'no_form'], ['/get-form', 'insecure_form']]) assert.deepEqual(await env.login(p), fail(reason, false), p);
  untouched();
});

test('expired, repeated, foreign or unreadable orders open nothing', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/login', { iat: Math.floor(Date.now() / 1000) - 90 }), fail('expired', false));
  assert.deepEqual(await env.login('/login', { user: 'ben' }), fail('wrong_user', false));
  assert.equal((await env.call('/login', { sealed: 'unsinn' })).reason, 'invalid_seal');
  assert.equal((await env.login('/login', { origins: 'x' })).reason, 'invalid_seal');
  assert.equal(env.portal.state.requests.length, 0);
  const sealed = env.sealed('/login');
  assert.equal((await env.call('/login', { sealed })).state, 'logged_in');
  env.reset();
  assert.equal((await env.call('/login', { sealed })).reason, 'replay');
  assert.equal(env.portal.state.requests.length, 0);
});

test('address rules: origin of the order, private network', opts, async () => {
  assert.equal((await env.login('/login', { url: env.foreign.url('/login') })).reason, 'origin_mismatch');
  const outside = 'http://portal.beispiel.de';
  assert.deepEqual(await env.login('/login', { origin: outside, url: `${outside}/login` }), fail('not_https', false));
  const local = 'https://localhost:1';
  assert.deepEqual(await env.login('/login', { origin: local, url: `${local}/login` }), fail('blocked_address', false));
  assert.equal((await env.login('/login', { origins: [outside] })).reason, 'not_https');
});

test('the portal session is separate and needs its id; an open form stays; the password is held before typing', opts, async () => {
  await env.call('/close', { session: env.session() });
  await env.call('/open', { url: env.foreign.url('/login') });
  const running = env.login('/app?delay=1500');
  let held = null;
  while (!held?.secrets) { await new Promise((r) => setTimeout(r, 100)); held = pool.existing('p:anna'); }
  assert.deepEqual(held.secrets, [SECRET]); assert.equal(held.signedIn, null);
  assert.equal((await env.call('/read', { session: 'geraten' })).status, 409);
  assert.equal((await env.call('/read')).title, 'Anmelden', 'without id only the form session');
  assert.deepEqual(await running, ok);
  assert.equal((await env.call('/read')).title, 'Anmelden'); assert.match((await env.read()).text, /Übersicht/);
  for (const bad of ['', 'x'.repeat(32), null]) assert.equal((await env.call('/read', { session: bad })).status, 409);
  assert.equal((await env.call('/read', { session: env.session() }, 'ben')).status, 409, 'another user sees nothing');
  assert.equal((await env.read('/open', { url: env.foreign.url('/login') })).status, 400, 'the portal session stays on the portal');
  await env.call('/close'); await env.call('/close', { session: env.session() });
});

test('no free context: the login gives up soon and nothing was sent', opts, async () => {
  for (const user of ['ben', 'cleo']) await env.call('/open', { url: env.portal.url('/nothing') }, user);
  env.reset();
  const start = Date.now();
  assert.deepEqual(await env.login('/login'), fail('busy', false));
  assert.ok(Date.now() - start < 10_000); untouched();
  for (const user of ['ben', 'cleo']) await env.call('/close', {}, user);
});

test('a signed-in portal: look only, no field, no unknown button, no changing request', opts, async () => {
  await env.login('/login'); env.reset();
  const p = await env.read();
  for (const [route, body] of [['/fill', { fields: [{ label: 'Suche', value: 'x' }] }], ['/upload', { ref: 'f1', filename: 'a.pdf', base64: 'QQ==' }], ['/submit', { ref: 'f1' }]]) {
    const r = await env.read(route, body); assert.equal(r.status, 409, route); assert.match(r.error, /nur gelesen/, route);
  }
  const refs = [...p.fields.map((f) => f.ref), ...p.buttons.filter((b) => ['Absenden', 'Daten speichern', 'Einzugsermächtigung'].includes(b.text)).map((b) => b.ref), p.links.find((l) => l.text === 'SEPA-Mandat').ref];
  assert.ok(refs.length >= 7);
  for (const ref of refs) assert.equal((await env.read('/click', { ref })).code, 'submit', ref);
  assert.equal(env.portal.state.requests.length, 0);
  assert.equal((await env.read('/click', { text: 'Verträge' })).title, 'Reiter');
  assert.equal((await env.read('/click', { text: '2' })).title, 'Seite 2');
  await env.read('/click', { text: 'Verlauf anzeigen' });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await env.read()).title, 'Versucht');
  assert.equal(env.portal.state.requests.filter((q) => q.method === 'PUT').length, 0);
});

test('a signed-in portal: the row itself is pressed, not a button that lies in its middle', opts, async () => {
  await env.login('/login');
  assert.equal((await env.read('/click', { text: 'Ordner Zeile' })).title, 'Zeile offen');
});

test('a page that shows the password: redacted also across a cut, no screenshot', opts, async () => {
  assert.deepEqual(await env.login('/to-echo'), ok);
  assert.match((await env.read()).text, /Ihr Passwort: •••/);
  const shot = await env.read('/screenshot');
  assert.equal(shot.status, 409); assert.equal(shot.base64, undefined);
  assert.deepEqual(await env.login('/long'), ok);
  const long = await env.read();
  assert.ok(!long.text.includes('Geh')); assert.match(long.text.slice(-10), /•/);
});

test('the password is in no answer, log line or file of the worker', opts, async () => {
  await env.call('/close', { session: env.session() });
  noPassword(env.answers.join('\n'), 'answers'); noPassword(env.logs.join('\n'), 'logs');
  assert.ok(env.logs.some((l) => /login eintrag-1 failed wrong_password/.test(l)));
  for (const f of fs.readdirSync(env.dataDir)) noPassword(fs.readFileSync(path.join(env.dataDir, f)).toString('latin1'), f);
  assert.equal(pool.stats().contexts, 0);
});

test('closing with queued jobs writes nothing into the closed database', opts, async () => {
  for (let i = 0; i < 4; i++) await env.call('/job/start', { steps: [{ op: 'open', url: env.portal.url('/nothing') }] });
  await env.close();
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(!env.logs.some((l) => /finalized|database is not open/.test(l)));
});
