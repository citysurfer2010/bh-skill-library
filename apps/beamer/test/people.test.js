'use strict';
/** Page "Personen": admin only, arguments checked before the gateway, pictures as images, drafts never on the Beamer. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');
const gateway = require('../lib/gateway');

const admin = { as: 'a@beispiel.de', role: 'admin' };
const FILM = 'own0123456789ab';
let t; let calls = [];
const SHOWS = [{ id: FILM, type: 'own', label: 'Ada, 2024', people: { ids: [1] }, draft: false }, { id: 'ownffffffffffff', type: 'own', label: 'Entwurf', people: { ids: [1] }, draft: true }, { id: 'seriesski', type: 'series', label: 'Ski' }];
before(async () => {
  t = await startApp();
  gateway.setCaller(async (name, args) => {
    calls.push([name, args]);
    if (name === 'faces_people_face') return JSON.stringify({ jpeg: Buffer.from('gesicht').toString('base64') });
    if (name === 'faces_people_set' && args.action === 'undo') throw new Error('Das lässt sich nicht mehr zurücknehmen');
    if (name === 'photoshows_list') return JSON.stringify(SHOWS);
    if (name === 'photoshows_sources') return JSON.stringify({ parts: [], music: [{ id: 'relax', label: 'Ruhig' }] });
    return JSON.stringify({ ok: name });
  });
});
after(() => { gateway.setCaller(null); return t.close(); });

const post = (url, body) => t.call(url, { method: 'POST', body, ...admin });

test('nur Admins, alle Wege', async () => {
  for (const [url, method, body] of [['/people'], ['/api/people'], ['/api/people/person/1'], ['/api/people/face/1'], ['/api/people/films'], ['/api/people/change', 'POST', { action: 'skip', group: 1 }], ['/api/people/film', 'POST', { people: ['Ada'] }], [`/api/people/films/${FILM}`, 'DELETE', {}]]) {
    assert.equal((await t.call(url, { method, body })).status, 401, url);
    assert.equal((await t.call(url, { method, body, as: 'u@beispiel.de', role: 'user' })).status, 403, url);
  }
  assert.equal(calls.length, 0);
});

test('Seite, Liste, eine Person, Gesicht als Bild', async () => {
  assert.match(await (await t.call('/people', admin)).text(), /people-page\.js/);
  assert.equal((await (await t.call('/api/people', admin)).json()).ok, 'faces_people_list');
  await t.call('/api/people/person/3?offset=120', admin);
  assert.deepEqual(calls.at(-1), ['faces_people_list', { person: 3, offset: 120 }]);
  const image = await t.call('/api/people/face/7', admin);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(image.headers.get('cache-control'), 'private, no-cache');
  assert.equal(await image.text(), 'gesicht');
  assert.equal((await t.call('/api/people/face/x', admin)).status, 400);
});

test('Ändern: nur bekannte Aktionen mit sauberen Angaben', async () => {
  assert.equal((await post('/api/people/change', { action: 'name', name: 'Ada', group: 4, unbekannt: 1 })).status, 200);
  assert.deepEqual(calls.at(-1), ['faces_people_set', { action: 'name', group: 4, name: 'Ada' }]);
  for (const body of [{ action: 'x' }, { action: 'no', person: '1' }, { action: 'name', name: ' ' }, { action: 'remove', faces: ['1'] }]) assert.equal((await post('/api/people/change', body)).status, 400, JSON.stringify(body));
  assert.equal((await t.call('/api/people/change', { method: 'POST', ...admin })).status, 415);
  const undo = await post('/api/people/change', { action: 'undo', undo: 3 });
  assert.equal(undo.status, 502);
  assert.match((await undo.json()).error, /nicht mehr/);
  await post('/api/people/change', { action: 'hide', person: 1, hidden: true });
  assert.equal(calls.at(-1)[0], 'beamer_menu_set', 'hidden persons leave the menu at once');
  const menu = calls.at(-1)[1].menu;
  assert.equal(menu.photoShows.some((s) => s.draft), false, 'a draft is no tile on the Beamer');
});

test('Filme: Liste ohne Entwürfe, Vorschau, Speichern, Löschen', async () => {
  const list = await (await t.call('/api/people/films', admin)).json();
  assert.deepEqual(list.films.map((f) => f.id), [FILM]);
  assert.equal(list.music[0].id, 'relax');
  calls = [];
  await post('/api/people/film', { people: ['Ada', 'Ben'], mode: 'all', last_years: 5, preview: true, save: true });
  assert.deepEqual(calls, [['photoshows_person_film', { people: ['Ada', 'Ben'], mode: 'all', last_years: 5, preview: true }]]);
  await post('/api/people/film', { people: ['Ada'], from: '2020-01-01', title: 'Ada', music: 'relax', save: true });
  assert.ok(calls.some(([name, args]) => name === 'photoshows_person_film' && args.save === true && args.mode === 'any'));
  assert.equal((await post('/api/people/film', { people: [] })).status, 400);
  assert.equal((await t.call(`/api/people/films/${FILM}`, { method: 'DELETE', body: {}, ...admin })).status, 200);
  assert.ok(calls.some(([name, args]) => name === 'photoshows_remove' && args.show === FILM));
  assert.equal((await t.call('/api/people/films/seriesski', { method: 'DELETE', body: {}, ...admin })).status, 400);
});

test('Regression: Entwürfe und Personen-Nummern verlassen den Server nicht', async () => {
  await post('/api/people/film', { people: ['Ada'] });
  const { shows } = await (await t.call('/api/shows', { as: 'u@beispiel.de', role: 'user' })).json();
  assert.deepEqual(shows.map((s) => s.id), [FILM, 'seriesski']);
  assert.equal(shows[0].personal, true);
  assert.equal(shows.some((s) => 'people' in s || 'draft' in s), false);
});
