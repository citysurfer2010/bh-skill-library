'use strict';
/** Photo topics: admin only, arguments checked before the gateway, previews as images. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');
const gateway = require('../lib/gateway');

const ID = 'a'.repeat(20);
const admin = { as: 'a@beispiel.de', role: 'admin' };
let t; let calls = [];
before(async () => {
  t = await startApp();
  gateway.setCaller(async (name, args) => {
    calls.push([name, args]);
    if (name === 'faces_topic_thumb') return JSON.stringify({ jpeg: Buffer.from('bild').toString('base64') });
    if (name === 'faces_topic_undo') throw new Error('Das lässt sich nicht mehr zurücknehmen');
    return JSON.stringify({ ok: name });
  });
});
after(() => { gateway.setCaller(null); return t.close(); });

test('nur Admins, alle Wege', async () => {
  for (const [url, method, body] of [['/api/topics/status'], ['/api/topics'], [`/api/topics/thumb/${ID}`], ['/api/topics/set', 'POST', { topic: 'work', ids: [ID] }], ['/api/topics/undo', 'POST', { undo: 1 }]]) {
    assert.equal((await t.call(url, { method, body })).status, 401, url);
    assert.equal((await t.call(url, { method, body, as: 'u@beispiel.de', role: 'user' })).status, 403, url);
  }
  assert.equal(calls.length, 0);
});

test('Zahlen, Liste, Vorschau', async () => {
  assert.equal((await (await t.call('/api/topics/status', admin)).json()).ok, 'faces_topic_status');
  await t.call('/api/topics?view=private', admin);
  assert.deepEqual(calls.at(-1), ['faces_topic_list', { view: 'private', offset: 0 }]);
  await t.call('/api/topics?view=paper&month=2026-03&offset=120', admin);
  assert.deepEqual(calls.at(-1), ['faces_topic_list', { view: 'paper', month: '2026-03', offset: 120 }]);
  const image = await t.call(`/api/topics/thumb/${ID}`, admin);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(await image.text(), 'bild');
  assert.equal(image.headers.get('cache-control'), 'private, no-cache', 'asked again after every change');
  const big = await t.call(`/api/topics/thumb/${ID}?size=large`, admin);
  assert.equal(big.headers.get('cache-control'), 'no-store');
  assert.deepEqual(calls.at(-1), ['faces_topic_thumb', { id: ID, large: true }]);
  assert.equal((await t.call('/api/topics/thumb/etwas', admin)).status, 400);
});

test('Umstellen: Bilder oder ganzer Tag; Fehler werden gezeigt', async () => {
  const set = (body) => t.call('/api/topics/set', { method: 'POST', body, ...admin });
  assert.equal((await set({ topic: 'private', ids: [ID] })).status, 200);
  assert.deepEqual(calls.at(-1), ['faces_topic_set', { topic: 'private', ids: [ID] }]);
  await set({ topic: 'work', day: '2026-03-04', view: 'unsure' });
  assert.deepEqual(calls.at(-1), ['faces_topic_set', { topic: 'work', day: '2026-03-04', view: 'unsure' }]);
  assert.equal((await set({ topic: 'x', ids: [ID] })).status, 400);
  assert.equal((await set({ topic: 'work', ids: ['../x'] })).status, 400);
  assert.equal((await t.call('/api/topics/set', { method: 'POST', ...admin })).status, 415);
  const undo = await t.call('/api/topics/undo', { method: 'POST', body: { undo: 9 }, ...admin });
  assert.equal(undo.status, 502);
  assert.match((await undo.json()).error, /nicht mehr/);
});

test('Seiten gibt es nur ueber ihre Route: eine kodierte Schreibweise umgeht die Rolle nicht', async () => {
  const user = { as: 'u@beispiel.de', role: 'user' };
  for (const url of ['/%74opics.html', '/topics.%68tml', '/%61dmin.html', '/TOPICS.HTML', '//topics.html']) {
    const res = await t.call(url, user);
    assert.notEqual(res.status, 200, url);
  }
  for (const url of ['/index.html', '/today.html', '/components/topics-view.js']) assert.equal((await t.call(url, user)).status, 200, url);
});
