'use strict';
/** E2E over HTTP against the test instance, without a browser: pages, assets and a draft from creation to discard. Nothing is sent. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const PORT = parseInt(process.env.PORT || '3400', 10);
const BASE = `http://127.0.0.1:${PORT}`;
const user = { 'x-user-email': 'nutzer@beispiel.de', 'x-user-role': 'user' };
const admin = { 'x-user-email': 'erika@beispiel.de', 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };
const get = (url, headers = {}) => fetch(BASE + url, { headers, redirect: 'manual' });
const send = async (method, url, body) => {
  const res = await fetch(BASE + url, { method, headers: { ...admin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const stripBase = (src) => src.split('?')[0].slice('/dispatch'.length);

before(async () => {
  const r = await fetch(`${BASE}/health`);
  if (r.status !== 200) throw new Error(`dispatch läuft nicht auf ${BASE}`);
});

test('ohne Anmeldung und ohne Admin-Rolle: eigene Fehlerseite statt App', async () => {
  for (const [headers, status, text] of [[{}, 401, /Nicht angemeldet/], [user, 403, /Keine Berechtigung/]]) {
    const res = await get('/', headers);
    assert.equal(res.status, status);
    const body = await res.text();
    assert.match(body, text);
    assert.doesNotMatch(body, /page-host/);
  }
});

test('angemeldet: Seite kommt, jedes verlinkte Asset lädt, tiefe Pfade liefern dieselbe Seite', async () => {
  const res = await get('/', admin);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store, must-revalidate');
  const html = await res.text();
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 7, `zu wenige Assets: ${urls.length}`);
  for (const u of urls) assert.equal((await get(stripBase(u), admin)).status, 200, u);
  for (const p of ['/sent', '/open', '/all', '/s/VS-0001', '/settings', '/credit']) assert.match(await (await get(p, admin)).text(), /home-page\.js/, p);
});

test('Strecke: Entwurf anlegen, ändern, in der Liste finden, verwerfen', async () => {
  const made = await send('POST', '/api/shipments', { title: 'Brief Musterstraße 3a', recipients: [{ name: 'Erika Mustermann', email: 'erika@beispiel.de' }] });
  assert.equal(made.status, 201);
  assert.equal(made.data.status, 'Entwurf');
  const n = made.data.number;
  const changed = await send('PATCH', `/api/shipments/${n}`, { version: made.data.version, subject: 'Neuer Betreff' });
  assert.equal(changed.data.subject, 'Neuer Betreff');
  assert.equal((await send('PATCH', `/api/shipments/${n}`, { version: made.data.version, subject: 'Zu spät' })).status, 409);
  const list = await (await get('/api/shipments?view=due&q=neuer', admin)).json();
  assert.deepEqual(list.items.map((x) => x.number), [n]);
  assert.equal((await send('POST', `/api/shipments/${n}/discard`, {})).data.status, 'Verworfen');
});

test('unbekannte Adresse: 404-Seite, unter /api/ JSON', async () => {
  const page = await get('/gibt-es-nicht', admin);
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const api = await get('/api/gibt-es-nicht', admin);
  assert.equal(api.status, 404);
  assert.equal((await api.json()).code, 404);
});
