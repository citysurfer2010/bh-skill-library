'use strict';
/** Standard queries (one tap on the start page) and navigation links. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('./helpers');
const store = require('../lib/store');
const queries = require('../lib/queries');
const navigation = require('../lib/navigation');
const { runLocal } = require('../lib/local-tools');
const { systemPrompt } = require('../lib/prompt');

// The coverage run uses the same database again, so every run has its own people.
const RUN = Date.now().toString(36);
const ME = `anna-${RUN}@beispiel.de`;

test('standard queries: saved per person, same title replaces, at most 12, counted on use', async () => {
  const chat = store.createChat(ME);
  assert.match(await runLocal(chat, ME, 'query_save', { title: 'Stundenplan morgen', prompt: 'Was haben die Kinder morgen?' }), /gespeichert/);
  assert.match(await runLocal(chat, ME, 'query_save', { title: 'stundenplan MORGEN', prompt: 'Was haben die Kinder morgen, fällt etwas aus?' }), /ersetzt/);
  assert.match(await runLocal(chat, ME, 'query_save', { title: '', prompt: 'x' }), /Fehler/);
  const [q] = queries.list(ME); assert.equal(queries.list(ME).length, 1); assert.match(q.prompt, /fällt etwas aus/);
  assert.equal(queries.use('fremd@beispiel.de', q.id), null, 'not for others');
  assert.equal(queries.use(ME, q.id).prompt, q.prompt); assert.equal(queries.list(ME)[0].uses, 1);
  for (let i = 0; i < 11; i++) queries.save(ME, { title: `Frage ${i}`, prompt: `p${i}` });
  assert.match(queries.save(ME, { title: 'eine zu viel', prompt: 'p' }).error, /Höchstens 12/);
  assert.match(systemPrompt(ME, { kind: 'chat', mode: 'do' }), /Saved standard queries[\s\S]*stundenplan morgen/i);
  assert.match(await runLocal(chat, ME, 'query_delete', { id: q.id }), /gelöscht/);
  assert.match(await runLocal(chat, ME, 'query_delete', { id: q.id }), /gibt es nicht/);
});

test('standard queries: a first question asked twice is offered once, not when saved', () => {
  const who = `oft-${RUN}@beispiel.de`;
  for (const t of ['Was steht heute an?', 'was steht heute an', 'Wetter morgen?']) { const c = store.createChat(who); store.addMessage(c.id, { role: 'user', content: t }); store.addMessage(c.id, { role: 'user', content: 'Was steht heute an?' }); }
  assert.deepEqual(queries.repeated(who).map((r) => r.n), [2]);
  assert.match(systemPrompt(who, { kind: 'chat', mode: 'do' }), /started a chat with repeatedly[\s\S]*2x: Was steht heute an\?/);
  assert.doesNotMatch(systemPrompt(who, { kind: 'routine', mode: 'do' }), /repeatedly/);
  queries.save(who, { title: 'Heute', prompt: 'Was steht heute an?' });
  assert.deepEqual(queries.repeated(who), []);
});

test('navigation: Google and Apple links, address encoded, mode mapped', async () => {
  const out = navigation.links({ destination: 'Hauptstraße 5 & Co, 10827 Berlin', mode: 'transit' });
  const line = out.split('\n').at(-1);
  const [g, a] = [...line.matchAll(/\((https:[^)]+)\)/g)].map((m) => new URL(m[1]));
  assert.equal(g.host, 'www.google.com'); assert.equal(g.searchParams.get('destination'), 'Hauptstraße 5 & Co, 10827 Berlin'); assert.equal(g.searchParams.get('travelmode'), 'transit');
  assert.equal(a.host, 'maps.apple.com'); assert.equal(a.searchParams.get('daddr'), 'Hauptstraße 5 & Co, 10827 Berlin'); assert.equal(a.searchParams.get('dirflg'), 'r');
  assert.match(navigation.links({}), /Fehler/);
  assert.match(await runLocal(store.createChat(ME), ME, 'navigation', { destination: 'Zoo Berlin' }), /maps\.apple\.com\/\?daddr=Zoo\+Berlin/);
});

test('answer text: a line of route links becomes a navigation card, other links stay links', () => {
  const vm = require('node:vm'); const ctx = { window: {}, URL };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/components/zottel-text.js'), 'utf8'), ctx);
  const r = ctx.window.ZottelText.render;
  const line = navigation.links({ destination: 'Zoo "Berlin" <b>' }).split('\n').at(-1);
  const html = r(`Fahrt etwa 20 Minuten.\n${line}`);
  assert.match(html, /<p>Fahrt etwa 20 Minuten.<\/p><div class="zt-nav"/);
  assert.match(html, /<strong>Zoo &quot;Berlin&quot; &lt;b&gt;<\/strong>/);
  assert.match(html, /class="bh-btn bh-btn-primary" href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=/);
  assert.doesNotMatch(r('[Karte](https://evil.example/maps.apple.com/)'), /zt-nav/);
  // Answer links are blue: the primary button needs its own text colour, else blue on blue (08.12.2026).
  assert.match(fs.readFileSync(path.join(__dirname, '../public/css/zottel-office.css'), 'utf8'), /\.zt-nav \.zt-nav-actions a\.bh-btn-primary \{ color: var\(--bh-on-primary\); \}/);
  assert.doesNotMatch(r('Siehe [Google Maps](https://www.google.com/maps/dir/?api=1&destination=x) für mehr'), /zt-nav/);
});

test('routes: list, use and delete only own standard queries', async () => {
  const t = await startApp();
  try {
    const { id } = queries.save(`r-${RUN}@beispiel.de`, { title: 'Bahn', prompt: 'Wann fährt die nächste Bahn?' });
    assert.equal((await (await t.call('/api/queries', { as: `r-${RUN}@beispiel.de` })).json()).queries.length, 1);
    assert.equal((await (await t.call('/api/queries', { as: 'x@beispiel.de' })).json()).queries.length, 0);
    const headers = { origin: t.base };
    assert.equal((await t.call(`/api/queries/${id}/use`, { as: 'x@beispiel.de', method: 'POST', headers })).status, 404);
    assert.equal((await t.call(`/api/queries/${id}`, { as: 'x@beispiel.de', method: 'DELETE', headers })).status, 404);
    assert.equal((await t.call(`/api/queries/${id}`, { as: `r-${RUN}@beispiel.de`, method: 'DELETE', headers })).status, 204);
  } finally { await t.close(); }
});
