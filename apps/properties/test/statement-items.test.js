'use strict';
/** The cost lines of a draft in step 1: hide, rename, add, remove. Sum, letter and typed values are checked on the server. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./letter-fixtures');
const { startApp } = require('./helpers');
const { make, flat, save, release, me, records, closeDb } = require('./review-helpers');
const letter = require('../lib/letter');

let others; let app;
before(async () => { others = await fx.startOthers(); app = await startApp(); });
after(async () => { await app.close(); await others.close(); closeDb(); });

const admin = { as: 'anna@beispiel.de', role: 'admin' };
const api = async (method, url, body) => {
  const res = await app.call(`/api${url}`, { ...admin, method, body, headers: { origin: app.base } });
  return { status: res.status, body: await res.json() };
};
const items = (f) => records.list('cost_item', { cost_statement: f.statement }).items;
const example = (more = {}) => flat({ items: [{ cost_type: 'water', amount_cents: 36500 }, { cost_type: 'caretaker', amount_cents: 7300 }, { cost_type: 'management_fee', amount_cents: 30000 }], ...more });
const find = (f, type) => items(f).find((i) => i.cost_type === type);
const toggle = (p, item, allocatable, more = {}) => api('POST', `/statements/${p.statement.number}/items/${item.number}`, { version: p.statement.version, item_version: item.version, allocatable, ...more });
const pdfText = async (number) => { const p = await app.call(`/api/statements/${number}/letter-preview.pdf`, admin); assert.equal(p.status, 200); return fx.textOf(Buffer.from(await p.arrayBuffer())); };

test('Zeile ausblenden: Summe und Brief ohne sie, eingetippte Werte bleiben; einschalten geht auch bei nicht umlagefähiger Art', async () => {
  const f = example();
  const first = save(f, { paid_override_cents: 100000, heating_method: 'days' });
  assert.equal(first.costs_cents, 43800);
  const off = await toggle(first, find(f, 'caretaker'), false);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual([off.body.costs_cents, off.body.result_cents - first.result_cents], [36500, -7300]);
  assert.deepEqual([off.body.paid_override_cents, off.body.heating_method, off.body.stale], [100000, 'days', false]);
  assert.equal(records.get('utility_statement', off.body.statement.number).paid_override_cents, 100000);
  assert.ok(!off.body.lines.some((l) => /Hauswart/.test(l.label)));
  if (fx.hasPdftotext) { const text = await pdfText(off.body.statement.number); assert.match(text, /Wasserversorgung/); assert.doesNotMatch(text, /Hauswart|Verwaltergebühr/); }
  const on = await toggle(off.body, find(f, 'management_fee'), true);
  assert.equal(on.body.costs_cents, 66500, 'a person decides; the window says what the ordinance says');
  const found = await api('GET', `/agreements/${f.agreement}/receipts?year=2025`);
  const fee = found.body.receipts[0].items.find((i) => i.cost_type === 'management_fee');
  assert.deepEqual([fee.allocatable, fee.type_allocatable, fee.excluded, fee.removable], [true, false, false, false]);
});

test('umbenennen und Beträge ändern: der Name steht so in der Rechnung und im Brief; ohne Doppelpunkt', async () => {
  const f = example();
  const first = save(f);
  const water = find(f, 'water');
  const url = `/statements/${first.statement.number}/items/${water.number}`;
  const bad = await api('POST', url, { version: first.statement.version, item_version: water.version, title: 'Wasser: kalt' });
  assert.match(bad.body.error, /ohne Doppelpunkt/);
  const out = await api('POST', url, { version: first.statement.version, item_version: water.version, title: 'Kaltwasser laut Abrechnung', amount_cents: 40000, total_cents: 800000, key_share: 5, key_total: 100, allocation_key: 'mea' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const line = out.body.lines.find((l) => l.label.endsWith('Kaltwasser laut Abrechnung'));
  assert.deepEqual([line.amount_cents, line.total_cents, line.key_share, line.key_total], [40000, 800000, 5, 100]);
  if (fx.hasPdftotext) assert.match(await pdfText(out.body.statement.number), /Kaltwasser laut Abrechnung/);
});

test('Zeile hinzufügen und wieder entfernen: nur selbst hinzugefügte lassen sich entfernen', async () => {
  const f = example();
  const first = save(f);
  const nk = first.statement.number;
  const added = await api('POST', `/statements/${nk}/items`, { version: first.statement.version, cost_type: 'garden', title: 'Baumpflege', amount_cents: 1200 });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.costs_cents, 45000);
  const item = find(f, 'garden');
  const paper = find(f, 'water');
  const kept = await api('DELETE', `/statements/${nk}/items/${paper.number}?version=${added.body.statement.version}&item_version=${paper.version}`);
  assert.equal(kept.status, 409);
  assert.match(kept.body.error, /ausblenden/);
  const gone = await api('DELETE', `/statements/${nk}/items/${item.number}?version=${added.body.statement.version}&item_version=${item.version}`);
  assert.equal(gone.body.costs_cents, 43800);
  assert.equal(find(f, 'garden'), undefined);
  const empty = flat();
  records.archive('cost_statement', empty.statement, { version: records.get('cost_statement', empty.statement).version }, me);
  const draft = save(empty);
  const none = await api('POST', `/statements/${draft.statement.number}/items`, { version: draft.statement.version, cost_type: 'garden', title: 'Baumpflege', amount_cents: 1200 });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /keine Hausgeldabrechnung/);
});

test('freigegeben 409, fremder Posten 404, Mietvertrag-Ausschluss 409, alte Version 409: nichts ändert sich', async () => {
  const f = example();
  const other = example();
  const first = save(f);
  const water = find(f, 'water');
  const foreign = await toggle(first, find(other, 'water'), false);
  assert.equal(foreign.status, 404);
  make('cost_exclusion', { agreement: f.agreement, cost_type: 'caretaker', reason: 'Beispiel' });
  const excluded = await toggle(save(f, { version: first.statement.version }), find(f, 'caretaker'), true);
  assert.match(excluded.body.error, /Laut Mietvertrag nicht umlagefähig/);
  const old = await toggle(first, water, false);
  assert.equal(old.status, 409);
  assert.equal(find(f, 'water').allocatable, true, 'the transaction is rolled back');
  const now = save(f, { version: records.get('utility_statement', first.statement.number).version });
  release(now);
  const fixed = records.get('utility_statement', now.statement.number);
  const refused = await api('POST', `/statements/${fixed.number}/items/${water.number}`, { version: fixed.version, item_version: water.version, allocatable: false });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Korrektur erstellen/);
  assert.equal((await api('POST', `/statements/${fixed.number}/items`, { version: fixed.version, cost_type: 'garden', title: 'Baumpflege', amount_cents: 1 })).status, 409);
});
