'use strict';
/** RBAC: outgoing post is for admins only, pages and data, from the browser and from outside. Every route is checked. */
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, tmpDir } = require('./helpers');

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);
const { ROUTES } = require('../routes/table');
const { PERSON } = require('../routes/shipments');

const PAGES = ['/', '/sent', '/open', '/all', '/s/VS-0001', '/s/VS-0001/letter', '/new', '/settings', '/credit', '/app.html'];
const url = (p) => `/api${p.replace(':ref', 'VS-0001').replace(':id', '1')}`;
const API = [['GET', '/api/me'], ...[...ROUTES, ...PERSON].map(([m, p]) => [m.toUpperCase(), url(p)])];
const user = { as: 'u@beispiel.de', role: 'user' };

let t;
before(async () => { t = await startApp(); });
after(() => t.close());

for (const [method, u] of [...PAGES.slice(0, -1).map((p) => ['GET', p]), ...API]) {
  test(`${method} ${u}: ohne Anmeldung 401, andere Rolle 403`, async () => {
    assert.equal((await t.call(u, { method })).status, 401);
    assert.equal((await t.call(u, { method, ...user, body: method === 'GET' ? undefined : {} })).status, 403);
  });
}

test('Admin kommt auf jede Seite', async () => {
  for (const p of PAGES.slice(0, -1)) assert.equal((await t.call(p, { as: 'a@beispiel.de', role: 'admin' })).status, 200, p);
});

test('/api/external: nur mit App-Schlüssel, für admin; der Werkzeug-Name nur für eine bekannte Person', async () => {
  const get = (headers) => t.call('/api/external/shipments', { headers }).then((r) => r.status);
  assert.equal(await get({}), 401);
  assert.equal(await get({ 'x-act-as-secret': 'falsch'.padEnd(48, 'y') }), 401);
  assert.equal(await get({ 'x-act-as-secret': SECRET, 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'user' }), 403);
  assert.equal(await get({ 'x-act-as-secret': SECRET, 'x-act-as-user': 'niemand' }), 403);
  assert.equal(await get({ 'x-act-as-secret': SECRET, 'x-act-as-user': 'a' }), 200, 'a opened the page above');
});

test('/api/external kennt kein Senden, Prüfen, Bestätigen oder Stornieren', async () => {
  for (const [method, p] of PERSON) {
    const res = await t.call(url(p).replace('/api', '/api/external'), { method: method.toUpperCase(), body: method === 'get' ? undefined : {}, headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' } });
    assert.equal(res.status, 403, `${method} ${p}`);
  }
});

test('Änderungen aus dem Browser nur von der eigenen Seite', async () => {
  const res = await t.call('/api/send', { method: 'POST', as: 'a@beispiel.de', role: 'admin', body: {}, headers: { origin: 'https://boese.beispiel.de' } });
  assert.equal(res.status, 403);
});
