'use strict';
/**
 * RBAC: who may do what, and login stays closed if something is missing.
 * Add an entry here for every new protected route (table PROTECTED).
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv } = require('./helpers');

// [method, path, required role]
const PROTECTED = [
  ['GET', '/', 'user'],
  ['GET', '/review', 'user'],
  ['GET', '/api/documents', 'admin'],
  ['GET', '/api/dms-meta', 'admin'],
  ['GET', '/api/properties', 'admin'],
  ['GET', '/api/documents?link=unit:U-1', 'admin'],
  ['GET', '/api/watch', 'admin'],
  ['GET', '/api/imports/adopt', 'admin'],
  ['GET', '/api/name-templates', 'admin'],
  ['GET', '/api/name-templates/impact?scope=default&key=', 'admin'],
  ['GET', '/api/me', 'user'],
  ['GET', '/api/me/api-keys', 'user'],
  ['GET', '/admin', 'admin'],
];

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

for (const [method, url, role] of PROTECTED) {
  test(`${method} ${url}: ohne Anmeldung 401`, async () => {
    assert.equal((await t.call(url, { method })).status, 401);
  });

  if (role === 'admin') {
    test(`${method} ${url}: als user 403, als admin 200`, async () => {
      assert.equal((await t.call(url, { method, as: 'u@beispiel.de', role: 'user' })).status, 403);
      assert.equal((await t.call(url, { method, as: 'a@beispiel.de', role: 'admin' })).status, 200);
    });
  } else {
    test(`${method} ${url}: als user 200`, async () => {
      assert.equal((await t.call(url, { method, as: 'u@beispiel.de', role: 'user' })).status, 200);
    });
  }
}

// changing name templates: admins only, from the own origin (the preview and apply also change nothing for others)
for (const [method, url, body] of [['PUT', '/api/name-templates', { scope: 'default', key: '', title_tpl: '{Dokumentart}' }], ['POST', '/api/name-templates/preview', { scope: 'default', key: '' }], ['POST', '/api/name-templates/apply', { scope: 'default', key: '' }]]) {
  test(`${method} ${url}: ohne Anmeldung 401, als user 403, als admin ok`, async () => {
    assert.equal((await t.call(url, { method, body })).status, 401);
    assert.equal((await t.call(url, { method, body, as: 'u@beispiel.de', role: 'user' })).status, 403);
    assert.equal((await t.call(url, { method, body, as: 'a@beispiel.de', role: 'admin', headers: { origin: 'http://evil.example' } })).status, 403); // another origin is refused before anything happens
    if (url.endsWith('/apply')) return; // would rename documents: the 403 is the point
    assert.equal((await t.call(url, { method, body, as: 'a@beispiel.de', role: 'admin' })).status, 200);
  });
}

// upload: admins only, from the own origin; nothing is read before the checks pass
test('POST /api/documents/upload: ohne Anmeldung 401, als user 403, fremde Herkunft 403, als admin geprüft (leer = 400)', async () => {
  const up = ({ as, role, origin } = {}) => fetch(`${t.base}/api/documents/upload`, { method: 'POST', body: Buffer.from('%PDF-1.4 x'),
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'a.pdf', ...(as ? { 'x-user-email': as, 'x-user-role': role } : {}), ...(origin ? { origin } : {}) } });
  assert.equal((await up({})).status, 401);
  assert.equal((await up({ as: 'u@beispiel.de', role: 'user' })).status, 403);
  assert.equal((await up({ as: 'a@beispiel.de', role: 'admin', origin: 'http://evil.example' })).status, 403);
  const mine = await up({ as: 'a@beispiel.de', role: 'admin', origin: t.base });
  assert.equal(mine.status, 409, 'admin gets through to the work (no inbox folder yet)');
});

// the file of a document: admins only; vendor files of the viewer like every other asset only for signed-in people
test('GET /api/documents/:id/content: ohne Anmeldung 401, als user 403, als admin geprüft', async () => {
  const url = '/api/documents/D999999/content';
  assert.equal((await t.call(url)).status, 401);
  assert.equal((await t.call(url, { as: 'u@beispiel.de', role: 'user' })).status, 403);
  assert.equal((await t.call(url, { as: 'a@beispiel.de', role: 'admin' })).status, 404);
  assert.equal((await t.call('/vendor/pdfjs/legacy/build/pdf.min.mjs')).status, 401);
});

// read a document again: admins only, from the own origin (that it must be an own one: regression-first-real-run.test.js)
test('POST /api/documents/:id/retry: ohne Anmeldung 401, als user 403, fremde Herkunft 403, als admin geprüft', async () => {
  const url = '/api/documents/D999999/retry'; // a number no other suite makes (the coverage run shares one database)
  assert.equal((await t.call(url, { method: 'POST' })).status, 401);
  assert.equal((await t.call(url, { method: 'POST', as: 'u@beispiel.de', role: 'user' })).status, 403);
  assert.equal((await t.call(url, { method: 'POST', as: 'a@beispiel.de', role: 'admin', headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal((await t.call(url, { method: 'POST', as: 'a@beispiel.de', role: 'admin', headers: { origin: t.base } })).status, 404, 'admin gets through to the work (no such document)');
});

test('ohne TRUST_PROXY_AUTH=1 werden die Kopfzeilen ignoriert', async () => {
  for (const flag of [undefined, '0', 'true', '']) {
    resetAuthEnv(flag === undefined ? {} : { TRUST_PROXY_AUTH: flag });
    assert.equal((await t.call('/api/me', { as: 'evil@beispiel.de', role: 'admin' })).status, 401, `TRUST_PROXY_AUTH=${flag}`);
  }
});

test('DEV_USER_EMAIL gilt nur ohne TRUST_PROXY_AUTH=1', async () => {
  resetAuthEnv({ DEV_USER_EMAIL: 'dev@beispiel.de', DEV_USER_ROLE: 'admin' });
  const me = await (await t.call('/api/me')).json();
  assert.equal(me.email, 'dev@beispiel.de');
  assert.equal(me.role, 'admin');
  assert.equal((await t.call('/admin')).status, 200);

  resetAuthEnv({ TRUST_PROXY_AUTH: '1', DEV_USER_EMAIL: 'dev@beispiel.de', DEV_USER_ROLE: 'admin' });
  assert.equal((await t.call('/api/me')).status, 401, 'DEV_USER darf hinter dem Proxy nicht greifen');
});

test('Kopfzeilen: Name und Rolle werden übernommen, E-Mail normalisiert', async () => {
  const me = await (await t.call('/api/me', { as: ' Eva@Beispiel.de ', role: 'admin', name: 'Eva Muster' })).json();
  assert.deepEqual(me, { id: 'eva@beispiel.de', email: 'eva@beispiel.de', name: 'Eva Muster', role: 'admin' });
});

test('unbekannte Rolle ist user, auch bei abweichender Schreibweise', async () => {
  for (const role of ['superadmin', 'Admin', 'ADMIN', 'root']) {
    const res = await t.call('/api/me', { as: 'u@beispiel.de', role });
    assert.equal((await res.json()).role, 'user', role);
    assert.equal((await t.call('/admin', { as: 'u@beispiel.de', role })).status, 403, role);
  }
  assert.equal((await (await t.call('/api/me', { as: 'u@beispiel.de' })).json()).role, 'user');
});

test('ungültige E-Mail in der Kopfzeile bleibt draußen', async () => {
  for (const as of ['keine-mail', '@', 'a@', '@b']) {
    assert.equal((await t.call('/api/me', { as, role: 'admin' })).status, 401, as);
  }
});

test('Vertrauliche Dokumente: nur Admins, in Liste und Detail; Bezüge ändern nur Admins', async () => {
  const documents = require('../lib/documents');
  const secret = documents.create({ drive_id: `rbac-secret-${process.pid}-${Date.now()}`, main_cat: 'gesundheit', doc_type: 'medical_report', confidential: true }, 'owner@beispiel.de');
  const open = documents.create({ drive_id: `rbac-open-${process.pid}-${Date.now()}`, main_cat: 'immobilien', doc_type: 'invoice' }, 'owner@beispiel.de');
  const admin = { as: 'a@beispiel.de', role: 'admin' };
  const ids = async (o) => (await (await t.call('/api/documents', o)).json()).items.map((d) => d.number);
  const seen = await ids(admin); assert.ok(seen.includes(secret.number) && seen.includes(open.number)); // other runs may share the database
  assert.equal((await t.call(`/api/documents/${secret.number}`, admin)).status, 200);
  for (const o of [{ as: 'u@beispiel.de', role: 'user' }, { as: 'owner@beispiel.de', role: 'user' }]) { // the route itself is for admins only, the owner too
    assert.equal((await t.call('/api/documents', o)).status, 403); assert.equal((await t.call(`/api/documents/${secret.number}`, o)).status, 403);
    assert.equal((await t.call(`/api/documents/${open.number}/links`, { ...o, method: 'POST', body: { kind: 'unit', ref: 'U-1' } })).status, 403);
    assert.equal((await t.call(`/api/documents/${open.number}/links/unit/U-1`, { ...o, method: 'DELETE' })).status, 403);
  }
  const ref = `U-${process.pid}`;
  assert.equal((await t.call(`/api/documents/${open.number}/links`, { ...admin, method: 'POST', body: { kind: 'unit', ref, label: 'Musterstraße 3a WE 27' } })).status, 200);
  assert.equal((await t.call(`/api/documents?link=unit:${ref}`, admin).then((r) => r.json())).items.length, 1);
  assert.equal((await t.call('/api/documents/D999999/links', { ...admin, method: 'POST', body: { kind: 'unit', ref: 'U-1' } })).status, 404);
  assert.equal((await t.call(`/api/documents/${open.number}/links/unit/${ref}`, { ...admin, method: 'DELETE' })).status, 200);
});

test('API-Keys sind pro Benutzer getrennt', async () => {
  const created = await (await t.call('/api/me/api-keys', { method: 'POST', as: 'a@beispiel.de', body: { label: 'eigener' } })).json();
  const other = await (await t.call('/api/me/api-keys', { as: 'b@beispiel.de' })).json();
  assert.ok(!other.keys.some((k) => k.id === created.id), 'fremder Key sichtbar');
  assert.equal((await t.call(`/api/me/api-keys/${created.id}`, { method: 'DELETE', as: 'b@beispiel.de' })).status, 404);
});

test('Marken-Dateien laden ohne Anmeldung, die Oberfläche nicht', async () => {
  assert.equal((await t.call('/favicon.svg')).status, 200);
  assert.equal((await t.call('/manifest.webmanifest')).status, 200);
  assert.equal((await t.call('/branding/nav-icon.svg')).status, 200);
  assert.equal((await t.call('/components/pages/home-page.js')).status, 401);
});
