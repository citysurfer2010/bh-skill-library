'use strict';
/**
 * RBAC: the board is for admins only, pages and data, from the browser and from outside; a private case belongs to its creator.
 * Every route of routes/table.js is checked. New page routes go into PAGES.
 */
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv, tmpDir } = require('./helpers');

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);
const { ROUTES, PERSON } = require('../routes/table');

const PAGES = ['/', '/actions', '/board', '/list', '/mine', '/c/V000001', '/settings', '/app.html'];
const API = [['GET', '/api/me'], ['PUT', '/api/case-types/other'], ...[...ROUTES, ...PERSON].map(([m, p]) => [m.toUpperCase(), `/api${p.replace(':ref', 'V000001').replace(/:(id|sub)/, '1').replace(':key', 'other').replace(':contact', 'C000001')}`])];
const admin = { as: 'a@beispiel.de', role: 'admin' };
const other = { as: 'b@beispiel.de', role: 'admin' };
const user = { as: 'u@beispiel.de', role: 'user' };

let t; let secretCase;
before(async () => {
  t = await startApp();
  secretCase = await (await t.call('/api/cases', { method: 'POST', ...admin, body: { title: 'Nur für mich', type: 'other', assignee_kind: 'me', private: true } })).json();
});
after(() => t.close());
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

for (const [method, url] of [...PAGES.slice(0, -1).map((p) => ['GET', p]), ...API]) {
  test(`${method} ${url}: ohne Anmeldung 401, andere Rolle 403`, async () => {
    assert.equal((await t.call(url, { method })).status, 401);
    assert.equal((await t.call(url, { method, ...user, body: method === 'GET' ? undefined : {} })).status, 403);
  });
}

test('Admin kommt auf jede Seite', async () => {
  for (const p of PAGES.slice(0, -1)) assert.equal((await t.call(p, admin)).status, 200, p);
});

test('Privater Vorgang: für andere Admins nicht da, weder in der Liste noch einzeln noch änderbar', async () => {
  assert.equal(secretCase.private, true);
  const list = await (await t.call('/api/cases', other)).json();
  assert.ok(!list.items.some((c) => c.number === secretCase.number));
  for (const [method, , tool] of ROUTES.filter(([, p]) => p.includes(':ref'))) {
    const url = `/api${ROUTES.find((r) => r[2] === tool)[1].replace(':ref', secretCase.number).replace(':id', '1')}`;
    assert.equal((await t.call(url, { method: method.toUpperCase(), ...other, body: method === 'get' ? undefined : { title: 'x', version: 1, text: 'x', item: 'x', kind: 'url', type: 'tax', description: 'x', amount_cents: 1 } })).status, 404, tool);
  }
});

test('außen: ohne Schlüssel 401, Rolle user 403, für jede Route', async () => {
  for (const [method, p] of ROUTES) {
    const url = `/api/external${p.replace(':ref', secretCase.number).replace(/:(id|sub)/, '1').replace(':key', 'other').replace(':contact', 'C000001')}`;
    const m = method.toUpperCase();
    assert.equal((await t.call(url, { method: m, headers: { 'x-user-email': 'a@beispiel.de', 'x-user-role': 'admin' } })).status, 401, url);
    assert.equal((await t.call(url, { method: m, headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'u@beispiel.de', 'x-act-as-role': 'user' } })).status, 403, url);
  }
  assert.equal((await t.call('/api/external/case-types/other', { method: 'PUT', headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' } })).status, 404, 'Einstellungen gibt es außen nicht');
});

test('Werkzeug-Gateway: Benutzername zählt nur für genau eine Admin-Person, die die App kennt', async () => {
  const as = (name) => t.call('/api/external/cases', { headers: { 'x-act-as-secret': SECRET, 'x-act-as-user': name } });
  assert.equal((await as('a')).status, 200);
  assert.equal((await as('niemand')).status, 403);
  await t.call('/api/me', user);
  assert.equal((await as('u')).status, 403, 'kein Admin');
  await t.call('/api/me', { as: 'a@zweite.beispiel.de', role: 'admin' });
  assert.equal((await as('a')).status, 403, 'zweimal derselbe Name: nicht raten');
});

test('Änderungen aus dem Browser nur von der eigenen Herkunft', async () => {
  const post = (origin) => t.call('/api/cases', { method: 'POST', ...admin, headers: { origin }, body: { title: 'x', type: 'other', assignee_kind: 'me' } });
  assert.equal((await post('https://boese.beispiel.de')).status, 403);
  assert.equal((await post(t.base)).status, 201);
});

test('ohne TRUST_PROXY_AUTH=1 werden die Kopfzeilen ignoriert; DEV_USER nur ohne Proxy', async () => {
  for (const flag of [undefined, '0', 'true', '']) {
    resetAuthEnv(flag === undefined ? {} : { TRUST_PROXY_AUTH: flag });
    assert.equal((await t.call('/api/me', { as: 'evil@beispiel.de', role: 'admin' })).status, 401, `TRUST_PROXY_AUTH=${flag}`);
  }
  resetAuthEnv({ DEV_USER_EMAIL: 'dev@beispiel.de', DEV_USER_ROLE: 'admin' });
  assert.equal((await (await t.call('/api/me')).json()).role, 'admin');
  resetAuthEnv({ TRUST_PROXY_AUTH: '1', DEV_USER_EMAIL: 'dev@beispiel.de', DEV_USER_ROLE: 'admin' });
  assert.equal((await t.call('/api/me')).status, 401);
});

test('unbekannte Rolle und ungültige E-Mail bleiben draußen', async () => {
  for (const role of ['superadmin', 'Admin', 'ADMIN', 'root']) assert.equal((await t.call('/api/cases', { as: 'u@beispiel.de', role })).status, 403, role);
  for (const as of ['keine-mail', '@', 'a@', '@b']) assert.equal((await t.call('/api/me', { as, role: 'admin' })).status, 401, as);
});

test('Marken-Dateien laden ohne Anmeldung, die Oberfläche nicht', async () => {
  for (const f of ['/favicon.svg', '/manifest.webmanifest', '/branding/nav-icon.svg']) assert.equal((await t.call(f)).status, 200, f);
  assert.equal((await t.call('/components/pages/home-page.js')).status, 401);
});
