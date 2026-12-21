'use strict';
/** Automatic sign-in: browser_login is a stand-in. Switch, sealed format, locks, spacing, fixed words only. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { me, calls, printed, start, stop, answers, says, call, make, change, login, one, later, reset, lastLog, open, entry } = require('./login-stand-in');
const fs = require('node:fs');
const http = require('node:http');
const { tmpDir } = require('./helpers');

before(start);
after(stop);

test('Schalter aus = kein Login, auch nach dem Ausschalten', async () => {
  says({ state: 'logged_in' });
  const p = await make({ name: 'Aus', auto: false, username: 'aus' });
  const res = await login(p.id);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'switch_off');
  assert.equal(calls.length, 0);
  assert.deepEqual([(await lastLog()).result, (await lastLog()).code], ['denied', 'switch_off']);
});

test('Anmeldung: versiegelt im festgelegten Format, Antwort nur {state}', async () => {
  const p = await make({ username: 'format' });
  says({ state: 'logged_in', password: entry().password, detail: 'x' });
  const res = await login(p.id);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { state: 'logged_in' });
  const { user, name, args } = calls.at(-1);
  assert.deepEqual([user, name, Object.keys(args)], ['erika.anmeldung', 'browser_login', ['sealed']]);
  assert.ok(!args.sealed.includes(entry().password));
  const plain = open(args.sealed);
  assert.deepEqual({ ...plain, iat: 0, nonce: '' }, { v: 1, id: String(p.id), user: 'erika.anmeldung', origin: 'https://portal.beispiel.de', url: 'https://portal.beispiel.de/login', username: 'format', password: entry().password, origins: [], iat: 0, nonce: '' });
  assert.ok(Math.abs(plain.iat - Date.now() / 1000) < 5);
  later();
  await login(p.id);
  assert.notEqual(open(calls.at(-1).args.sealed).nonce, plain.nonce);
  const log = await lastLog();
  assert.deepEqual([log.actor, log.purpose, log.action, log.result, log.code], ['testapp', 'Abrechnung holen', 'login', 'logged_in', 'ok']);
});

test('nach wrong_password und account_locked kein weiterer Versuch, bis neues Passwort oder Freigabe', async () => {
  for (const [reason, code] of [['wrong_password', 'locked_wrong_password'], ['account_locked', 'locked_account']]) {
    const username = `falsch-${reason}`;
    const p = await make({ username });
    const twin = await make({ username: username.toUpperCase(), name: 'Zweiter Eintrag, gleiches Konto' });
    says({ state: 'failed', reason, sent: false }); // locks at once, sent or not
    assert.deepEqual(await (await login(p.id)).json(), { state: 'failed' });
    later();
    const before = calls.length;
    for (const id of [p.id, p.id, twin.id]) {
      const res = await login(id);
      assert.equal(res.status, 409);
      assert.equal((await res.json()).code, code);
    }
    assert.equal((await one(p.id)).lock_code, reason);
    // Saving again with the same password, or switching off and on, does not unlock.
    await change(p.id, { username, password: '' });
    await change(p.id, { username, auto: false, password: '' });
    await change(p.id, { username });
    assert.equal((await login(p.id)).status, 409);
    assert.equal(calls.length, before, 'der Browser wurde trotzdem gefragt');
    assert.equal((await (await change(p.id, { username, password: 'Neues-Passwort-1' })).json()).locked, false);
    says({ state: 'logged_in', sent: true });
    assert.equal((await login(p.id)).status, 200);
    assert.equal(calls.length, before + 1);
    // The rejected password stays rejected when it comes back.
    assert.equal((await (await change(p.id, { username })).json()).locked, true);
    const free = await call(`/api/portals/${p.id}/unlock`, { method: 'POST', as: me });
    assert.equal((await free.json()).locked, false);
    assert.deepEqual([(await lastLog()).action, (await lastLog()).purpose], ['unlock', 'Geprüft, erneut erlauben']);
  }
});

test('schon ein gesendeter Versuch ohne logged_in sperrt, auch ohne Antwort oder ohne "sent"', async () => {
  const cases = [
    [() => JSON.stringify({ state: 'blocked', reason: 'code', sent: true }), 'code'],
    [() => JSON.stringify({ state: 'failed', reason: 'unknown', sent: true }), 'unknown'],
    [() => JSON.stringify({ state: 'failed', reason: 'portal_error' }), 'portal_error'],
    [() => { throw new Error('weg'); }, 'gateway_unavailable'],
    [() => 'kein JSON', 'bad_answer'],
  ];
  let n = 0;
  for (const [fn, code] of cases) {
    const p = await make({ username: `gesendet-${n += 1}` });
    answers(fn);
    assert.equal((await login(p.id)).status, 200);
    assert.equal((await lastLog()).code, code);
    later();
    const before = calls.length;
    assert.equal((await (await login(p.id)).json()).code, 'locked_unclear', code);
    assert.equal(calls.length, before);
  }
});

test('nichts gesendet oder angemeldet: keine Sperre; zwischen zwei gesendeten Versuchen 10 Minuten', async () => {
  const p = await make({ username: 'abstand' });
  says({ state: 'blocked', reason: 'captcha', sent: false });
  assert.equal((await login(p.id)).status, 200);
  assert.equal((await login(p.id)).status, 200, 'nicht gesendet zählt nicht');
  says({ state: 'logged_in', sent: true });
  assert.equal((await login(p.id)).status, 200);
  const before = calls.length;
  const early = await login(p.id);
  assert.equal(early.status, 429);
  assert.equal((await early.json()).code, 'too_soon');
  later(9);
  assert.equal((await login(p.id)).status, 429);
  assert.equal(calls.length, before);
  later(11);
  assert.equal((await login(p.id)).status, 200);
});

test('Versuch steht vor dem Aufruf in der Datenbank: nach einem Neustart bleibt gesperrt; gleichzeitig nur einer', async () => {
  const p = await make({ username: 'neustart' });
  let release;
  answers(() => new Promise((r) => { release = r; }));
  const before = calls.length;
  const first = login(p.id);
  while (calls.length === before) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await (await login(p.id)).json()).code, 'busy');
  assert.deepEqual([(await lastLog()).action, (await lastLog()).code], ['login', 'busy']);
  const { getDb } = require('../lib/db');
  assert.equal(getDb().prepare("SELECT count(*) AS n FROM usage_log WHERE result = 'open'").get().n, 1);
  delete require.cache[require.resolve('../lib/login')]; // a new process knows nothing of the running call
  const fresh = require('../lib/login');
  later();
  await assert.rejects(fresh.login({ email: me, app: 'testapp' }, p.id, 'x'), { code: 'locked_unclear' });
  release(JSON.stringify({ state: 'logged_in', sent: true }));
  assert.deepEqual(await (await first).json(), { state: 'logged_in' });
  assert.equal((await one(p.id)).locked, false);
  assert.equal(calls.length, before + 1);
});

test('nur feste Wörter: fremde Gründe und Gateway-Fehler mit Passwort im Text werden nicht übernommen', async () => {
  const p = await make({ username: 'woerter' });
  const cases = [
    [() => JSON.stringify({ state: 'failed', reason: `fehler ${entry().password}`, sent: false }), 'failed', 'other'],
    [() => JSON.stringify({ state: 'blocked', code: 'origin_mismatch', sent: false }), 'blocked', 'origin_mismatch'],
    [() => `Fehler: ${entry().password}`, 'failed', 'bad_answer'],
    [() => JSON.stringify({ state: entry().password }), 'failed', 'bad_answer'],
    [() => { throw new Error(`boom ${entry().password}`); }, 'failed', 'gateway_unavailable'],
  ];
  for (const [fn, state, code] of cases) {
    reset();
    answers(fn);
    const text = await (await login(p.id)).text();
    assert.deepEqual(JSON.parse(text), { state });
    assert.equal((await lastLog()).code, code);
  }
  assert.ok(!(await (await call('/api/log', { as: me })).text()).includes(entry().password));
});

test('ohne Zweck, ohne Browser-Schlüssel und mit falschem Schlüssel: kein Versuch', async () => {
  const p = await make({ username: 'ohne' });
  later();
  const before = calls.length;
  assert.equal((await login(p.id, {})).status, 400);
  for (const [name, value, status] of [['BH_KEYS_BROWSER_KEY', '', 503], ['BH_KEYS_KEY', '', 503], ['BH_KEYS_KEY', '44'.repeat(32), 409]]) {
    const right = process.env[name];
    process.env[name] = value;
    try {
      const res = await login(p.id);
      assert.equal(res.status, status, name);
      assert.ok(!(await res.text()).includes(entry().password));
    } finally { process.env[name] = right; }
  }
  assert.equal(calls.length, before);
});

test('echter Gateway-Aufruf: tools/call browser_login als Person, Werkzeugfehler zählt als nicht erreichbar', async () => {
  const seen = []; let reply = { result: { content: [{ type: 'text', text: '{"state":"logged_in"}' }] } };
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => { seen.push({ headers: req.headers, body: JSON.parse(body) }); res.end(JSON.stringify(reply)); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const token = `${tmpDir()}/token`; fs.writeFileSync(token, 'test-token\n');
  Object.assign(process.env, { BH_MCP_URL: `http://127.0.0.1:${server.address().port}/mcp`, BH_GATEWAY_TOKEN_FILE: token });
  delete require.cache[require.resolve('../lib/gateway')];
  const real = require('../lib/gateway');
  try {
    assert.equal(await real.browserLogin(me, 'abc'), '{"state":"logged_in"}');
    assert.equal(seen[0].headers['x-act-as'], 'erika.anmeldung');
    assert.equal(seen[0].headers.authorization, 'Bearer test-token');
    assert.deepEqual(seen[0].body.params, { name: 'browser_login', arguments: { sealed: 'abc' } });
    reply = { result: { isError: true, content: [{ type: 'text', text: 'Fehler: x' }] } };
    await assert.rejects(real.browserLogin(me, 'abc'), { message: 'gateway' });
  } finally { server.close(); }
});

test('Passwort steht auf keiner Konsole', () => assert.ok(!printed.join('\n').includes(entry().password)));
