'use strict';
/** Unit: the app runs IN this process so that c8 measures server.js, routes and lib. HTTP suites run in a separate process. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv, appHeaders } = require('./helpers');
const errorPage = require('../lib/error-page');

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

const user = { as: 'u@beispiel.de', role: 'user' };

test('GET /health → 200', async () => {
  const r = await t.call('/health');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).skill, 'keys');
});

test('Öffentliche Bündel', async () => {
  for (const u of ['/api/build-id', '/bh-styles.css', '/app.css', '/app.js', '/build-version-check.js']) {
    assert.equal((await t.call(u)).status, 200, u);
  }
});

test('GET / setzt Cache-Buster an lokale Assets', async () => {
  assert.match(await (await t.call('/', user)).text(), /app\.js\?v=[a-z0-9]+/);
});

test('Kaputtes JSON mit Passwort → 400, ohne Echo und ohne Log', async () => {
  const lines = []; const original = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    for (const [url, extra] of [['/api/portals', { 'x-user-email': 'u@beispiel.de' }], ['/api/external/portals/1/login', appHeaders('u@beispiel.de')]]) {
      const bad = await fetch(t.base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: '{"password":"Kaputt-Geheim-1' });
      assert.equal(bad.status, 400, url);
      assert.doesNotMatch(await bad.text(), /Kaputt-Geheim|node_modules|at .*\.js/);
    }
  } finally { console.error = original; }
  assert.doesNotMatch(lines.join('\n'), /Kaputt-Geheim/);
});

test('Fehlerbehandlung: 500 mit Vorgangsnummer, ohne Interna', () => {
  const sent = {};
  const res = { status(s) { sent.status = s; return this; }, json(b) { sent.body = b; return this; }, set() { return this; }, type() { return this; }, send(b) { sent.body = b; return this; } };
  const original = console.error;
  const lines = [];
  console.error = (...a) => lines.push(a.join(' '));
  try { errorPage.errorHandler(new Error('geheimes Detail'), { originalUrl: '/api/x' }, res, () => {}); } finally { console.error = original; }
  assert.doesNotMatch(lines.join('\n'), /geheimes Detail/, 'auch im Log keine Meldung');
  assert.equal(sent.status, 500);
  assert.match(sent.body.incident, /^[0-9a-f]{8}$/);
  assert.doesNotMatch(JSON.stringify(sent.body), /geheimes Detail/);
});

test('Fehlerseite escaped die Meldung', () => {
  let body = '';
  const res = { status() { return this; }, set() { return this; }, type() { return this; }, send(b) { body = b; return this; } };
  errorPage.sendError({ originalUrl: '/x' }, res, { status: 403, message: '<script>x</script>' });
  assert.doesNotMatch(body, /<script>x<\/script>/);
  assert.match(body, /&lt;script&gt;/);
});
