'use strict';
/**
 * E2E over HTTP against the test instance, without a browser: a user's paths through the real app.
 * validate.test.js checks the JS syntax; how it looks is not covered here.
 */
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
const stripBase = (src) => src.split('?')[0].slice('/cases'.length);

before(async () => {
  const r = await fetch(`${BASE}/health`);
  if (r.status !== 200) throw new Error(`cases läuft nicht auf ${BASE}`);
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
  for (const p of ['/actions', '/board', '/list', '/mine', '/c/V000001', '/settings']) assert.match(await (await get(p, admin)).text(), /home-page\.js/, p);
});

test('Strecke: anlegen, Untervorgang, kommentieren, verknüpfen, abschließen', async () => {
  const made = await send('POST', '/api/cases', { title: 'Heizung Musterstraße 3a', type: 'damage', assignee_kind: 'me', checklist: false });
  assert.equal(made.status, 201);
  const n = made.data.number;
  assert.equal((await send('POST', `/api/cases/${n}/subcases`, { title: 'Handwerker anrufen' })).status, 201);
  assert.equal((await send('POST', `/api/cases/${n}/comments`, { text: 'Termin steht' })).status, 200);
  const linked = await send('POST', `/api/cases/${n}/links`, { kind: 'url', url: 'https://beispiel.de/angebot', label: 'Angebot' });
  assert.equal(linked.data.links.length, 1);
  const open = await send('PATCH', `/api/cases/${n}`, { version: linked.data.version, status: 'done' });
  assert.equal(open.status, 409);
  assert.equal(open.data.code, 'open_children');
  const done = await send('PATCH', `/api/cases/${n}`, { version: linked.data.version, status: 'done', close_children: true });
  assert.deepEqual(done.data.progress, { done: 1, total: 1 });
  const stale = await send('PATCH', `/api/cases/${n}`, { version: linked.data.version, title: 'Zu spät' });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, 'version');
});

test('unbekannte Adresse: 404-Seite, unter /api/ JSON', async () => {
  const page = await get('/gibt-es-nicht', admin);
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const api = await get('/api/gibt-es-nicht', admin);
  assert.equal(api.status, 404);
  assert.equal((await api.json()).code, 404);
});
