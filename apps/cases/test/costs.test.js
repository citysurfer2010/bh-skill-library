'use strict';
/** Costs per case: sums without counting twice, bookings confirmed by a person and never split beyond their amount, the report for other apps. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const costs = require('../lib/costs');
const query = require('../lib/query');
const view = require('../lib/view');
const { load } = require('../lib/access');
const { closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
const max = { email: 'max@beispiel.de', role: 'admin' };
const booking = { id: 7, booked_on: '2026-12-10', amount_cents: -30000, account: 'Hauskonto', counterparty: 'Muster Sanitär', text: 'Rechnung 4711' };
let stubs; let t;
before(async () => {
  stubs = await startStubs((c) => (c.path === '/payments/bookings/7' ? booking : c.path === '/payments/bookings' ? { items: [booking] } : c.path === '/payments/accounts' ? { items: ['Hauskonto'] } : null));
  t = await startApp();
});
after(async () => { await t.close(); await stubs.close(); closeDb(); });

const make = (extra = {}, actor = me) => cases.create({ title: 'Rohrbruch', type: 'damage', assignee_kind: 'me', checklist: false, ...extra }, actor);
const cost = (c, amount_cents, extra = {}) => costs.add(c.number, { description: 'Arbeit', amount_cents, ...extra }, me);
const detail = (c, v = me) => view.detail(load(c.number, v), v);

test('rows and sums: total, paid, open, refunded; a main case also with what is below, each row once', () => {
  const main = make(); const sub = cases.create({ title: 'Trocknung', parent: main.number }, me);
  cost(main, 30000, { invoice_no: 'R-1', invoice_on: '2026-12-01', issuer: { ref: 'C000002', label: 'Muster Sanitär' }, document_ref: 'D000001', bearer: 'hoa', paid_on: '2026-12-10', paid_by: 'owner', allocate: 'no' });
  cost(main, -5000, { description: 'Erstattung Versicherung' });
  cost(sub, 12000);
  const d = detail(main);
  assert.deepEqual(d.costs.sums, { total: 30000, paid: 30000, open: 0, refunded: 5000 });
  assert.deepEqual(d.costs.with_below, { total: 42000, paid: 30000, open: 12000, refunded: 5000 });
  assert.equal(detail(sub).costs.with_below, null);
  assert.equal(d.costs.items[0].bearer_label, 'WEG'); assert.equal(d.costs.items[1].allocate, 'open');
  assert.ok(d.events.some((e) => e.kind === 'cost' && e.text.includes('300,00 €')));
  const list = query.list({ type: 'damage' }, me);
  assert.equal(list.items.find((x) => x.number === main.number).cost_cents, 42000);
  assert.equal(list.items.find((x) => x.number === sub.number).cost_cents, 12000);
  assert.equal(list.cost_cents, 42000, 'main and sub case in one list: each row counts once');
  assert.equal(d.can_delete, false);
});

test('input is checked; change and remove are written to the history', () => {
  const c = make();
  for (const [bad, message] of [[{ amount_cents: 1.5 }, /Cent/], [{ amount_cents: 0 }, /Cent/], [{ description: '' }, /Beschreibung/], [{ invoice_on: '1.2.2026' }, /Datum/], [{ bearer: 'x' }, /Kostenträger/], [{ paid_by: 'x' }, /bezahlt von/i], [{ allocate: 'x' }, /umlegen/i], [{ document_ref: 'x' }, /Dokument/]]) {
    assert.throws(() => costs.add(c.number, { description: 'a', amount_cents: 100, ...bad }, me), message);
  }
  const row = cost(c, 100).costs.items[0];
  assert.equal(costs.change(c.number, row.id, { amount_cents: 250, paid_by: 'other', paid_by_name: 'Erika Mustermann' }, me).costs.items[0].paid_by_label, 'Erika Mustermann');
  assert.equal(costs.remove(c.number, row.id, me).costs.items.length, 0);
  assert.throws(() => costs.change(c.number, row.id, {}, me), /nicht gefunden/);
});

test('private cases: their costs are nowhere for others', () => {
  const c = make({ private: true }); cost(c, 999);
  assert.throws(() => costs.add(c.number, { description: 'a', amount_cents: 1 }, max), /nicht gefunden/);
  assert.ok(!costs.report({}, max).items.some((x) => x.case.number === c.number));
  assert.ok(costs.report({}, me).items.some((x) => x.case.number === c.number));
});

test('booking: suggested, confirmed by a person, takes account and date, never split beyond its amount', async () => {
  const c = make(); const a = cost(c, 20000).costs.items[0]; const b = cost(c, 15000).costs.items.at(-1);
  const hits = await costs.suggest(c.number, a.id, me);
  assert.equal(hits.items[0].id, 7); assert.equal(hits.items[0].free_cents, 30000);
  assert.equal(stubs.calls.at(-1).query.amount_cents, '20000');
  assert.equal(detail(c).costs.items[0].paid_on, null, 'a suggestion changes nothing');
  const out = await costs.assign(c.number, a.id, { tx_id: 7 }, me);
  assert.deepEqual([out.costs.items[0].account, out.costs.items[0].paid_on, out.costs.items[0].tx_id], ['Hauskonto', '2026-12-10', 7]);
  await assert.rejects(costs.assign(c.number, b.id, { tx_id: 7 }, me), /nur noch 100,00 €/);
  assert.equal((await costs.suggest(c.number, b.id, me)).items.length, 0, 'nothing free enough');
  assert.throws(() => costs.change(c.number, a.id, { amount_cents: 40000 }, me), /Buchung/);
  await costs.assign(c.number, a.id, { tx_id: '' }, me);
  assert.equal((await costs.assign(c.number, b.id, { tx_id: 7 }, me)).costs.items.at(-1).tx_id, 7);
});

test('report for other apps: by unit (also from the main case), period and type, with trade, company, proof and payment', async () => {
  const c = make({ subtype: 'fenster', fields: { company: { ref: 'C000002', label: 'Muster Sanitär' } }, links: [{ kind: 'unit', ref: 'musterstr-3a', label: 'Musterstraße 3a' }] });
  const sub = cases.create({ title: 'Scheibe', parent: c.number }, me);
  costs.add(sub.number, { description: 'Glas', amount_cents: 5000, invoice_on: '2026-11-03', document_ref: 'D000002' }, me);
  costs.add(c.number, { description: 'alt', amount_cents: 100, invoice_on: '2025-01-01' }, me);
  const get = async (q) => (await t.call(`/api/external/costs?${q}`, { headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } })).json();
  const out = await get('unit=musterstr-3a&from=2026-01-01&to=2026-12-31&type=damage');
  assert.equal(out.items.length, 1);
  const [row] = out.items;
  assert.deepEqual([row.amount_cents, row.document_ref, row.case.number, row.case.trade, row.case.company.ref, row.case.units[0].ref], [5000, 'D000002', sub.number, 'Fenster', 'C000002', 'musterstr-3a']);
  assert.equal((await get('unit=musterstr-3a&type=tax')).items.length, 0);
  assert.equal((await get('from=kaputt')).error, 'Datum als JJJJ-MM-TT');
});

test('assigning a booking is a click in the browser: no app key, no tool', async () => {
  const c = make(); const row = cost(c, 30000).costs.items[0];
  const url = `/cases/${c.number}/costs/${row.id}/booking`;
  const outside = await t.call(`/api/external${url}`, { method: 'PUT', body: { tx_id: 7 }, headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } });
  assert.equal(outside.status, 403);
  assert.equal((await t.call(`/api${url}`, { method: 'PUT', as: me.email, role: 'admin', body: { tx_id: 7 }, headers: { 'x-act-as-secret': stubs.secret } })).status, 403);
  assert.ok(!require('../routes/table').ROUTES.some(([, p]) => p.endsWith('/booking')));
});
