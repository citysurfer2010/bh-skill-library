'use strict';
/** RBAC: admins only, pages and data, from the browser and from outside. Every route of routes/table.js is checked. */
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv, tmpDir } = require('./helpers');

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);
const { ROUTES, PERSON_ROUTES } = require('../routes/table');

const PAGES = ['/', '/units', '/buildings', '/agreements', '/deposits', '/statements', '/contracts', '/accounts', '/suggestions', '/archive', '/rent-steps', '/units/U-0001', '/buildings/B-0001', '/agreements/RA-0001', '/deposits/KT-0001', '/contracts/SC-0001', '/accounts/BA-0001', '/statements/NK-0001', '/statements/RA-0001/2025'];
const API = [['GET', '/api/me'], ...ROUTES.map(([m, p]) => [m.toUpperCase(), `/api${p.replace(':object', 'unit').replace(':ref', 'U-0001')}`])];
const admin = { as: 'a@beispiel.de', role: 'admin' };
const user = { as: 'u@beispiel.de', role: 'user' };

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

test('ohne Anmeldung 401, mit Rolle user 403: alle Seiten und alle Routen', async () => {
  for (const [who, status] of [[{}, 401], [user, 403]]) {
    for (const url of PAGES) assert.equal((await t.call(url, who)).status, status, url);
    for (const [method, url] of API) assert.equal((await t.call(url, { ...who, method, body: method === 'GET' ? undefined : {} })).status, status, `${method} ${url}`);
  }
});

test('Hinweis bestätigen: nur Admin im Browser, nicht von außen', async () => {
  const path_ = '/ledger/:ref/confirm-notice';
  assert.ok(PERSON_ROUTES.some(([m, p]) => m === 'post' && p === path_) && !ROUTES.some(([, p]) => p === path_));
  for (const [who, status] of [[{}, 401], [user, 403]]) assert.equal((await t.call('/api/ledger/RA-0001/confirm-notice', { ...who, method: 'POST', body: {} })).status, status);
  const outside = await t.call('/api/external/ledger/RA-0001/confirm-notice', { method: 'POST', body: {}, headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' } });
  assert.equal(outside.status, 404);
});

test('Admin: Seiten kommen; Änderungen nur von der eigenen Herkunft', async () => {
  for (const url of PAGES) assert.equal((await t.call(url, admin)).status, 200, url);
  const bad = await t.call('/api/records/property', { ...admin, method: 'POST', body: { name: 'Fremd' }, headers: { origin: 'https://boese.example' } });
  assert.equal(bad.status, 403);
});

const ext = (headers) => t.call('/api/external/overview', { headers: { 'x-act-as-secret': SECRET, ...headers } });

test('von außen: nur mit Schlüssel und als Admin; Gateway-Name nur, wenn er eindeutig bekannt ist', async () => {
  assert.equal((await t.call('/api/external/overview', admin)).status, 401);
  assert.equal((await ext({ 'x-act-as-email': 'u@beispiel.de', 'x-act-as-role': 'user' })).status, 403);
  assert.equal((await ext({ 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' })).status, 200);
  assert.equal((await ext({ 'x-act-as-user': 'unbekannt' })).status, 403);
  await t.call('/api/me', admin);
  assert.equal((await ext({ 'x-act-as-user': 'a' })).status, 200);
  await t.call('/api/me', { as: 'a@anderswo.example', role: 'admin' });
  assert.equal((await ext({ 'x-act-as-user': 'a' })).status, 403);
});
