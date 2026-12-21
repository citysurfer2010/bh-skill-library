'use strict';
/** Only the web entry speaks for a person (X-Edge-Secret); production does not start without it. Security headers. */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { APP, tmpDir } = require('./helpers');
process.env.DATA_DIR = tmpDir();
const { startApp, appHeaders } = require('./helpers');

const SECRET = 'ab'.repeat(32);
let t;
before(async () => { t = await startApp(); });
after(() => t.close());
afterEach(() => { delete process.env.BH_KEYS_EDGE_SECRET; delete process.env.NODE_ENV; });

const person = { as: 'erika@beispiel.de' };

test('ohne passendes Geheimnis 401 auf allem außer /health und /api/external', async () => {
  process.env.BH_KEYS_EDGE_SECRET = SECRET;
  for (const url of ['/', '/api/me', '/api/portals', '/api/build-id', '/app.js', '/bh-styles.css', '/favicon.svg', '/branding/nav-icon.svg', '/API/portals', '/healthx', '/api/externalx']) {
    assert.equal((await t.call(url, person)).status, 401, url);
    assert.equal((await t.call(url, { ...person, headers: { 'x-edge-secret': 'falsch' } })).status, 401, url);
  }
  assert.equal((await t.call('/api/portals', { method: 'POST', ...person, body: {} })).status, 401);
  assert.equal((await t.call('/health')).status, 200);
  assert.equal((await t.call('/api/external/portals', { headers: appHeaders(person.as) })).status, 200);
  assert.equal((await t.call('/api/portals', { ...person, headers: { 'x-edge-secret': SECRET } })).status, 200);
});

test('in Produktion ohne Geheimnis: alles zu, und der Server startet nicht', async () => {
  process.env.NODE_ENV = 'production';
  assert.equal((await t.call('/api/portals', person)).status, 401);
  const env = { ...process.env, NODE_ENV: 'production', PORT: '0', DATA_DIR: tmpDir() };
  delete env.BH_KEYS_EDGE_SECRET;
  const run = spawnSync(process.execPath, [path.join(APP, 'server.js')], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /BH_KEYS_EDGE_SECRET fehlt/);
});

test('Sicherheits-Kopfzeilen an jeder Antwort, Inline-Skripte nur per Hash', async () => {
  for (const url of ['/', '/health', '/api/portals', '/gibt-es-nicht', '/api/external/portals']) {
    const h = (await t.call(url, person)).headers;
    assert.equal(h.get('x-frame-options'), 'DENY', url);
    assert.equal(h.get('x-content-type-options'), 'nosniff', url);
    assert.equal(h.get('referrer-policy'), 'no-referrer', url);
    assert.match(h.get('content-security-policy'), /default-src 'self';.*frame-ancestors 'none'/, url);
    assert.doesNotMatch(h.get('content-security-policy'), /script-src[^;]*unsafe/, url);
  }
  for (const url of ['/', '/gibt-es-nicht']) {
    const res = await t.call(url, person);
    const scripts = [...(await res.text()).matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length >= 1);
    for (const m of scripts) assert.ok(res.headers.get('content-security-policy').includes(`'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`), url);
  }
});
