'use strict';
/**
 * RBAC: who may do what, and login stays closed if something is missing.
 * Add an entry here for every new protected route (table PROTECTED).
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv, appHeaders, entry } = require('./helpers');

// [method, path]: every signed-in person, each on the own entries only. There is no admin area.
const PROTECTED = [
  ['GET', '/'], ['GET', '/new'], ['GET', '/entries/1'], ['GET', '/log'], ['GET', '/api/me'], ['GET', '/api/status'], ['GET', '/api/units'], ['GET', '/api/log'],
  ['GET', '/api/portals'], ['GET', '/api/portals/999999', 404], ['POST', '/api/portals', 400], ['PUT', '/api/portals/999999', 404],
  ['DELETE', '/api/portals/999999', 404], ['POST', '/api/portals/999999/reveal', 404],
  ['POST', '/api/portals/999999/unlock', 404], ['POST', '/api/portals/999999/allow-host', 404],
];

let t;
before(async () => { t = await startApp(); });
after(() => t.close());
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

for (const [method, url, status = 200] of PROTECTED) {
  test(`${method} ${url}: ohne Anmeldung 401, angemeldet ${status}`, async () => {
    assert.equal((await t.call(url, { method })).status, 401);
    assert.equal((await t.call(url, { method, as: 'u@beispiel.de', role: 'user' })).status, status);
  });
}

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
  }
  assert.equal((await (await t.call('/api/me', { as: 'u@beispiel.de' })).json()).role, 'user');
});

test('ungültige E-Mail in der Kopfzeile bleibt draußen', async () => {
  for (const as of ['keine-mail', '@', 'a@', '@b']) {
    assert.equal((await t.call('/api/me', { as, role: 'admin' })).status, 401, as);
  }
});

test('fremde Person und Admin sehen und ändern nichts', async () => {
  const owner = { as: 'erika@beispiel.de' };
  const made = await (await t.call('/api/portals', { method: 'POST', ...owner, body: entry({ auto: true }) })).json();
  await t.call(`/api/portals/${made.id}/reveal`, { method: 'POST', ...owner, body: { field: 'password' } });
  for (const who of [{ as: 'fremd@beispiel.de' }, { as: 'chef@beispiel.de', role: 'admin' }]) {
    assert.deepEqual(await (await t.call('/api/portals', who)).json(), { items: [] });
    assert.deepEqual(await (await t.call('/api/log', who)).json(), { items: [] });
    for (const [method, url, body] of [['GET', ''], ['PUT', '', entry()], ['DELETE', ''], ['POST', '/reveal', { field: 'password' }], ['POST', '/reveal', { field: 'note' }], ['POST', '/unlock', {}], ['POST', '/allow-host', { host: 'login.beispiel.de' }]]) {
      const res = await t.call(`/api/portals/${made.id}${url}`, { method, ...who, body });
      assert.equal(res.status, 404, `${who.as} ${method} ${url}`);
      assert.ok(!(await res.text()).includes(entry().password));
    }
    const headers = appHeaders(who.as, { 'x-act-as-role': 'admin' });
    assert.deepEqual(await (await t.call('/api/external/portals', { headers })).json(), { items: [] });
    assert.equal((await t.call(`/api/external/portals/${made.id}/login`, { method: 'POST', headers, body: { purpose: 'x' } })).status, 404);
  }
  assert.equal((await t.call(`/api/portals/${made.id}`, owner)).status, 200);
});

test('App-Schnittstelle: ein angemeldeter Browser-Nutzer ohne App-Schlüssel kommt nicht hinein', async () => {
  assert.equal((await t.call('/api/external/portals', { as: 'erika@beispiel.de', role: 'admin' })).status, 401);
  assert.equal((await t.call('/api/external/portals', { headers: { ...appHeaders('erika@beispiel.de'), 'x-act-as-email': '' } })).status, 400);
});

test('Ändernde Aufrufe von fremder Herkunft werden abgelehnt', async () => {
  const res = await t.call('/api/portals', { method: 'POST', as: 'erika@beispiel.de', body: entry(), headers: { origin: 'https://boese.beispiel.de' } });
  assert.equal(res.status, 403);
  Object.assign(process.env, { NODE_ENV: 'production', BH_KEYS_EDGE_SECRET: 'cd'.repeat(32) });
  try {
    const behindEdge = { 'x-edge-secret': process.env.BH_KEYS_EDGE_SECRET };
    assert.equal((await t.call('/api/portals', { method: 'POST', as: 'erika@beispiel.de', body: entry(), headers: behindEdge })).status, 403);
  } finally { delete process.env.NODE_ENV; delete process.env.BH_KEYS_EDGE_SECRET; }
});

test('Marken-Dateien laden ohne Anmeldung, die Oberfläche nicht', async () => {
  assert.equal((await t.call('/favicon.svg')).status, 200);
  assert.equal((await t.call('/manifest.webmanifest')).status, 200);
  assert.equal((await t.call('/branding/nav-icon.svg')).status, 200);
  assert.equal((await t.call('/components/pages/home-page.js')).status, 401);
});
