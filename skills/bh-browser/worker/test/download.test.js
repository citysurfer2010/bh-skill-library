'use strict';
/** Downloads from the signed-in test portal with a real Chromium. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, opts, PDF, PNG, PRIVATE } = require('./site/app');

let env; let page;
const link = (text) => page.links.find((l) => l.text === text).ref;
const button = (text) => page.buttons.find((b) => b.text === text).ref;
const get = (body) => env.read('/download', body);
const bytes = (r) => Buffer.from(r.base64, 'base64');

test('setup', opts, async () => {
  env = await setup();
  await env.call('/open', { url: env.portal.url('/nothing') });
  assert.match((await get({ url: '/doc/foto' })).error, /browser_login/);
  assert.equal((await env.login('/login')).state, 'logged_in');
  assert.equal((await env.call('/download', { url: '/doc/foto' })).status, 409, 'without the session id');
  page = await env.read();
});

test('by url and by link: PDF and picture, with name, type and size', opts, async () => {
  const a = await get({ url: '/doc/abrechnung.pdf' });
  assert.deepEqual([a.status, a.filename, a.mimeType, a.size], [200, 'Abrechnung 2025.pdf', 'application/pdf', PDF.length]); assert.ok(bytes(a).equals(PDF));
  const b = await get({ ref: link('Zählerfoto') });
  assert.deepEqual([b.filename, b.mimeType], ['foto.png', 'image/png']); assert.ok(bytes(b).equals(PNG));
});

test('the file host: only through a click, never by url; cookies stay with the portal', opts, async () => {
  env.reset();
  const no = await get({ url: env.foreign.url('/files/extern.pdf') });
  assert.equal(no.status, 400); assert.equal(env.foreign.state.requests.length, 0);
  assert.ok(bytes(await get({ ref: link('Protokoll (Datei-Host)') })).equals(PDF));
});

test('buttons: script fetch, redirect to the file host, new window', opts, async () => {
  for (const name of ['Abrechnung herunterladen', 'Bescheid öffnen', 'Im neuen Fenster öffnen', 'Beleg herunterladen', 'Nachweis anzeigen']) {
    const r = await get({ ref: button(name) });
    assert.equal(r.status, 200, `${name}: ${r.error}`); assert.ok(bytes(r).equals(PDF), name);
  }
  assert.equal((await env.read()).title, 'Mein Portal', 'the portal page stays');
  assert.match((await get({ ref: button('Ohne Wirkung anzeigen') })).error, /keine Datei/);
  const start = Date.now();
  assert.match((await get({ ref: button('Archiv herunterladen') })).error, /größer/, 'an endless POST answer is cut off');
  assert.ok(Date.now() - start < 3500);
});

test('form buttons: only a plain download button in a form without fields, and only for download', opts, async () => {
  for (const name of ['Herunterladen', 'PDF anzeigen']) {
    assert.equal((await env.read('/click', { ref: button(name) })).code, 'submit', `${name} stays closed to click`);
    const r = await get({ ref: button(name) });
    assert.equal(r.status, 200, `${name}: ${r.error}`); assert.ok(bytes(r).equals(PDF), name);
  }
  env.reset();
  for (const name of ['Download', 'PDF öffnen', 'Herunterladen und bestätigen']) assert.equal((await get({ ref: button(name) })).code, 'submit', name);
  assert.equal(env.portal.state.requests.length, 0);
});

test('content, size, private network and changing buttons are refused', opts, async () => {
  assert.match((await get({ ref: link('Kaputt') })).error, /keine PDF- oder Bilddatei/);
  assert.match((await get({ ref: link('Groß') })).error, /größer/);
  assert.match((await get({ ref: link('Groß ohne Längenangabe') })).error, /größer/);
  const inside = await get({ ref: link('Intern') });
  assert.equal(inside.status, 400); assert.match(inside.error, /nicht erlaubt/);
  assert.equal((await get({ url: `http://${PRIVATE}/x.pdf` })).status, 400);
  env.reset();
  for (const ref of [link('Vertrag löschen'), button('Daten speichern'), button('Absenden'), button('Einzugsermächtigung')]) assert.equal((await get({ ref })).code, 'submit');
  assert.equal(env.portal.state.requests.length, 0);
  assert.equal((await get({})).status, 400);
});

test('teardown', opts, async () => { await env.close(); });
