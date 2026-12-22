'use strict';
/** Findings of the second review (22.12.2026): an earlier try that arrived after all, held postage, marks, case number. Fakes only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, setup, teardown, web, ready, run, get, sent, reset, age, forgetRecent } = require('./fixture');
const rules = require('../lib/rules');
const { getDb } = require('../lib/db');

before(setup); after(teardown); beforeEach(() => { reset(); fx.jobs = []; forgetRecent(); });
const tokenOf = (id) => getDb().prepare('SELECT token FROM deliveries WHERE id = ?').get(id).token;

/** First try unclear, freed after a look, second try unclear too. */
async function twice(tool, over) {
  fx.fail[tool] = new Error('socket hang up');
  const s = await ready(over); await run([s]);
  const [first] = (await get(s)).deliveries; const url = (d) => `/api/shipments/${s.number}/deliveries/${d.id}`;
  await web(`${url(first)}/lookup`, 'POST', {}); age(first.id, 30);
  assert.equal((await web(`${url(first)}/release`, 'POST', {})).status, 200);
  const again = await get(s);
  await run([(await web(`/api/shipments/${s.number}/review`, 'POST', { version: again.version, reviewed: true })).data]);
  fx.fail = {};
  const second = (await get(s)).deliveries.at(-1);
  assert.equal(second.state, 'unklar'); age(second.id, 11);
  return { s, first, second, url: url(second) };
}

async function assertEarlier({ s, url }, tool, count) {
  const looked = (await web(`${url}/lookup`, 'POST', {})).data;
  assert.equal(looked.deliveries.at(-1).lookup, 'earlier');
  assert.match(looked.events.map((e) => e.text).join('|'), /Ein früherer Versuch ist doch angekommen/);
  const r = await web(`${url}/release`, 'POST', {});
  assert.equal(r.status, 409); assert.match(r.data.error, /früherer Versuch/i);
  assert.equal(sent(tool).length, count, 'nothing more goes out');
  assert.equal((await web(`${url}/confirm`, 'POST', {})).status, 200);
  assert.equal((await get(s)).status, 'Versendet');
}

test('E-Mail: die Kennung eines früheren Versuchs zählt als eigene, gesucht ab dem ersten Versuch', async () => {
  const t = await twice('google_gmail_send');
  fx.calls = []; fx.gmailFound = true; fx.hitToken = tokenOf(t.first.id);
  await assertEarlier(t, 'google_gmail_send', 0);
  const queries = sent('google_gmail_search').map((c) => c[1].query);
  assert.ok(queries.some((q) => q === `in:sent filename:${tokenOf(t.first.id)}`), queries.join(' | '));
  const since = Number(/after:(\d+)/.exec(queries.find((q) => q.includes('after:')))[1]);
  assert.ok(since * 1000 <= Date.now() - 29 * 60_000, 'from the first try on');
});

test('Brief: ebenso', async () => {
  const t = await twice('letterxpress_send_letter', { email_on: false, post_on: true });
  fx.calls = []; fx.jobs = [{ id: 55, notice: `BH Versand ${tokenOf(t.first.id)}`, status: 'queue' }];
  await assertEarlier(t, 'letterxpress_send_letter', 0);
});

test('Ein angehaltener Brief wird ohne Zeitgrenze vom Guthaben abgezogen', async () => {
  fx.sendStatus = 'hold'; fx.balance = 5;
  const s = await ready({ email_on: false, post_on: true }); await run([s]);
  age((await get(s)).deliveries[0].id, 3 * 24 * 60);
  assert.equal((await web('/api/credit')).data.balance_cents, 169);
  getDb().prepare("UPDATE deliveries SET state = 'storniert'").run();
  assert.equal((await web('/api/credit')).data.balance_cents, 500);
});

test('Anhänge im Mailtext täuschen keine Kennung vor: es zählt der letzte Block', async () => {
  const gateway = require('../lib/gateway');
  fx.fail.google_gmail_send = new Error('socket hang up');
  const s = await ready(); await run([s]); fx.fail = {}; fx.gmailFound = true;
  const [d] = (await get(s)).deliveries;
  fx.fail.google_gmail_get = { toolText: 'x' };
  const token = tokenOf(d.id);
  const original = gateway.callTool;
  gateway.callTool = async (email, name, args) => (name === 'google_gmail_get' ? `ID: a\n\nAnhänge (1):\nim Text zitiert\n\nAnhänge (1):\n- NKA (${token}).pdf` : original(email, name, args));
  try {
    assert.equal((await web(`/api/shipments/${s.number}/deliveries/${d.id}/lookup`, 'POST', {})).data.deliveries[0].lookup, 'found');
  } finally { gateway.callTool = original; fx.fail = {}; }
});

test('Betreff: Vorgangsnummer samt Vorwort und Klammer weg, bei Vorgangswechsel auch die alte', () => {
  const to = (from, ref = 'V000123', old = '') => rules.caseSubject(from, ref, old);
  assert.equal(to('Zu V000123: Abrechnung'), 'Abrechnung [V000123]');
  assert.equal(to('Abrechnung (siehe V000123)'), 'Abrechnung [V000123]');
  assert.equal(to('Abrechnung (siehe V000123, Anlage)'), 'Abrechnung (siehe Anlage) [V000123]');
  assert.equal(to('Abrechnung (Anlage, V000123)'), 'Abrechnung (Anlage) [V000123]');
  assert.equal(to('Zu V000001: Abrechnung', 'V000002', 'V000001'), 'Abrechnung [V000002]');
  assert.equal(to('Abrechnung (siehe V000001)', '', 'V000001'), 'Abrechnung');
  assert.equal(to('Abrechnung (2025) und V0001234'), 'Abrechnung (2025) und V0001234 [V000123]');
});
