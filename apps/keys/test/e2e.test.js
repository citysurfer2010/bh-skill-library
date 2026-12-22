'use strict';
/**
 * E2E over HTTP against the test instance, without a browser: a user's paths through the real app.
 * Checks the page, all assets it loads and the API key flow. validate.test.js checks the JS syntax.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { appHeaders, entry } = require('./helpers');

const PORT = parseInt(process.env.PORT || '3305', 10);
const BASE = `http://127.0.0.1:${PORT}`;
const user = { 'x-user-email': 'nutzer@beispiel.de', 'x-user-name': 'Nora Nutzer', 'x-user-role': 'user' };
const admin = { 'x-user-email': 'chef@beispiel.de', 'x-user-role': 'admin' };
const get = (url, headers = {}) => fetch(BASE + url, { headers, redirect: 'manual' });
const stripBase = (src) => src.split('?')[0].slice('/keys'.length);

before(async () => {
  const r = await fetch(`${BASE}/health`);
  if (r.status !== 200) throw new Error(`keys läuft nicht auf ${BASE}`);
});

test('ohne Anmeldung: eigene Fehlerseite statt App', async () => {
  const res = await get('/');
  assert.equal(res.status, 401);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const body = await res.text();
  assert.match(body, /Nicht angemeldet/);
  assert.doesNotMatch(body, /page-host/);
});

test('angemeldet: Seite kommt, jedes verlinkte Asset lädt', async () => {
  const res = await get('/', user);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store, must-revalidate');
  const html = await res.text();
  assert.match(html, /id="page-host"/);
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 7, `zu wenige Assets: ${urls.length}`);
  for (const u of urls) assert.equal((await get(stripBase(u), user)).status, 200, u);
});

test('Tiefe Pfade liefern dieselbe Seite', async () => {
  for (const p of ['/new', '/entries/5', '/log']) {
    const res = await get(p, user);
    assert.equal(res.status, 200, p);
    assert.match(await res.text(), /home-page\.js/);
  }
});

test('/api/me liefert Identität und Rolle', async () => {
  assert.deepEqual(await (await get('/api/me', user)).json(), { id: 'nutzer@beispiel.de', email: 'nutzer@beispiel.de', name: 'Nora Nutzer', role: 'user' });
});

test('Strecke: anlegen, sehen, anzeigen, ändern, andere App, löschen', async () => {
  const me = `strecke-${Date.now()}@beispiel.de`; // the coverage run reuses the database
  const headers = { 'x-user-email': me, 'content-type': 'application/json' };
  const send = (url, method, body) => fetch(BASE + url, { method, headers, body: body && JSON.stringify(body) });
  const created = await send('/api/portals', 'POST', entry());
  assert.equal(created.status, 201);
  const { id, auto, locked } = await created.json();
  assert.deepEqual([auto, locked], [false, false]);
  const listed = await (await get('/api/portals', headers)).text();
  assert.ok(![entry().username, entry().password, entry().note].some((s) => listed.includes(s)), 'Geheimnis in der Liste');
  assert.equal((await (await send(`/api/portals/${id}/reveal`, 'POST', { field: 'password' })).json()).value, entry().password);
  assert.equal((await send(`/api/portals/${id}`, 'PUT', entry({ name: 'Neu', password: '', note: undefined }))).status, 200);
  assert.equal((await (await send(`/api/portals/${id}/reveal`, 'POST', { field: 'note' })).json()).value, entry().note);
  const other = await (await get('/api/external/portals', appHeaders(me))).json();
  assert.deepEqual(Object.keys(other.items[0]).sort(), ['auto', 'bank', 'host', 'id', 'name', 'provider', 'units']);
  const off = await fetch(`${BASE}/api/external/portals/${id}/login`, { method: 'POST', headers: appHeaders(me, { 'content-type': 'application/json' }), body: JSON.stringify({ purpose: 'e2e' }) });
  assert.equal(off.status, 403);
  assert.equal((await send(`/api/portals/${id}`, 'DELETE')).status, 200);
  assert.equal((await get(`/api/portals/${id}`, headers)).status, 404);
  const log = await (await get('/api/log', headers)).json();
  assert.deepEqual(log.items.map((l) => l.action), ['delete', 'login', 'show_note', 'show_password']);
  if (process.env.TEST_TMP) {
    const serverLog = fs.readFileSync(path.join(process.env.TEST_TMP, 'server.log'), 'utf8');
    assert.ok(![entry().username, entry().password, entry().note].some((s) => serverLog.includes(s)), 'Geheimnis im Server-Log');
  }
});

test('unbekannte Adresse: 404-Seite, unter /api/ JSON', async () => {
  const page = await get('/gibt-es-nicht', user);
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const api = await get('/api/gibt-es-nicht', user);
  assert.equal(api.status, 404);
  assert.equal((await api.json()).code, 404);
});
