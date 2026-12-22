'use strict';
/** Follow-up rules: linked payments at every type, what counts as open or gone, adding a further payment, repair facts for other apps. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const costs = require('../lib/costs');
const view = require('../lib/view');
const { load } = require('../lib/access');
const { closeDb } = require('../lib/db');

const IBAN = 'DE02120300000000202051';
const OTHER = 'DE89370400440532013000';
const me = { email: 'erika@beispiel.de', role: 'admin' };
let orders; let next = 30; let broken; let stubs; let t;
const linked = (id, extra = {}) => orders.set(id, { id, status: 'open', source: 'upload', payee: 'Haus Muster', iban: IBAN, amount_cents: 777, qr_missing: [], paid_on: null, paid_from: 'Giro', ...extra });
function finance(c) {
  if (c.path === '/payments/orders' && c.method === 'POST') { next += 1; orders.set(next, { id: next, source: 'case', status: 'open', qr_missing: [], paid_on: null, paid_from: 'Giro', ...c.body }); return { ...orders.get(next) }; }
  const m = /^\/payments\/orders\/(\d+)(?:\/(\w+))?$/.exec(c.path);
  if (!m) return { status: 404, error: 'unbekannt' };
  if (broken) return { status: 404, error: 'Seite fehlt' };
  const o = orders.get(Number(m[1]));
  if (m[2] === 'attach') return o && o.status !== 'cancelled' ? { ...o } : { status: 409, error: 'Diese Zahlung lässt sich nicht verknüpfen' };
  if (!o) return { status: 404, error: 'Zahlung nicht gefunden' };
  if (m[2] === 'status') Object.assign(o, { status: c.body.status, paid_on: c.body.on || null });
  else if (m[2] === 'confirm') o.confirmed = c.body.confirmed;
  else if (m[2] === 'private') o.private_to = c.body.email || null;
  return { ...o };
}
before(async () => { stubs = await startStubs(finance); t = await startApp(); });
after(async () => { await t.close(); await stubs.close(); closeDb(); });
beforeEach(() => { orders = new Map(); broken = false; });

const make = (type, ids = []) => cases.create({ title: 'Vorgang', type, assignee_kind: 'me', checklist: false, links: ids.map((id) => ({ kind: 'payment', ref: String(id) })) }, me);
const json = async (p) => { const r = await p; return { status: r.status, body: await r.json() }; };
const page = (url, method = 'GET', body) => json(t.call(`/api${url}`, { method, body, as: me.email, role: 'admin' }));
const tool = (url, method = 'GET', body) => json(t.call(`/api/external${url}`, { method, body, headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } }));
const pay = (c, body, call = page) => call(`/cases/${c.number}/payment`, 'PUT', { payee: 'Haus Muster', iban: IBAN, amount_cents: 777, ...body });
const detail = (c) => view.detail(load(c.number, me), me);

test('a linked payment of any type is taken over before a payment is prepared: no second one', async () => {
  linked(6); const c = make('property_admin', [6]);
  assert.equal((await pay(c)).status, 409);
  assert.equal(orders.size, 1);
  assert.deepEqual((await page(`/cases/${c.number}/payment`)).body.all.map((x) => x.order.id), [6]);
});

test('a cancelled or deleted link does not count as open: paying the rest finishes the case', async () => {
  linked(7, { status: 'cancelled' }); linked(8);
  const c = make('payment', [7, 8, 99]);
  const s = (await page(`/cases/${c.number}/payment`)).body;
  await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: s.seen, finance_id: 8 });
  await page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20', finance_id: 8 });
  assert.equal(detail(c).status, 'done');
});

test('closing a case whose only link is cancelled does not ask', async () => {
  linked(9, { status: 'cancelled' }); const c = make('payment', [9]);
  assert.equal((await page(`/cases/${c.number}`, 'PATCH', { version: detail(c).version, status: 'done' })).status, 200);
});

test('a status that cannot be set after paying is in the history with the reason', async () => {
  linked(10); const c = make('payment', [10]);
  cases.create({ title: 'Teil', parent: c.number }, me);
  const s = (await page(`/cases/${c.number}/payment`)).body;
  await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: s.seen });
  await page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20' });
  assert.notEqual(detail(c).status, 'done');
  assert.ok(detail(c).events.some((e) => e.text.startsWith('Status nicht automatisch geändert: ')));
});

test('only "Zahlung nicht gefunden" means gone; any other 404 is a disturbance and drops nothing', async () => {
  const c = make('payment'); await pay(c);
  broken = true;
  assert.equal((await page(`/cases/${c.number}/payment`)).status, 404);
  broken = false;
  assert.equal((await page(`/cases/${c.number}/payment`)).body.all.length, 1);
});

test('same amount and same IBAN or payee: refused; otherwise asked, and only a person in the browser can say yes', async () => {
  linked(11); const c = make('payment', [11]);
  for (const body of [{ payee: 'Anders' }, { iban: OTHER }]) assert.equal((await pay(c, { ...body, extra: true })).status, 409);
  for (const body of [{ amount_cents: 99 }, { payee: 'Anders', iban: OTHER }]) {
    const ask = await pay(c, body);
    assert.deepEqual([ask.status, ask.body.code], [409, 'extra_payment']);
    assert.match(ask.body.error, /^Zusätzlich zur offenen Zahlung über 7,77 € an Haus Muster anlegen\?/);
    assert.equal((await pay(c, { ...body, extra: true }, tool)).status, 409);
  }
  assert.equal(orders.size, 1);
  assert.equal((await pay(c, { amount_cents: 99, extra: true })).status, 200);
  assert.equal(orders.size, 2);
});

test('costs for other apps say kind of work, frequent use, location and the day of the work; unknown stays unknown', async () => {
  const c = make('damage');
  costs.add(c.number, { description: 'Arbeit', amount_cents: 100, invoice_on: '2026-12-10' }, me);
  // a payment below the repair says what the repair says; a further repair below it speaks for itself
  const sub = cases.create({ title: 'Teil', type: 'payment', parent: c.number }, me);
  costs.add(sub.number, { description: 'Teil', amount_cents: 50 }, me);
  const own = cases.create({ title: 'Zweiter Schaden', type: 'damage', parent: c.number }, me);
  costs.add(own.number, { description: 'Teil', amount_cents: 60 }, me);
  const read = async () => (await tool('/costs?type=damage')).body.items.filter((x) => x.case.number === c.number)[0];
  const pick = (r) => [r.work_kind, r.frequent_use, r.location, r.done_on];
  assert.deepEqual(pick(await read()), [null, null, null, null]);
  const set = async (fields) => assert.equal((await page(`/cases/${c.number}`, 'PATCH', { version: detail(c).version, fields })).status, 200);
  await set({ work_kind: 'Reparatur', frequent_use: 'Ja', location: 'Sondereigentum', finished_on: '2026-12-05' });
  assert.deepEqual(pick(await read()), ['repair', 'yes', 'unit', '2026-12-05']);
  assert.deepEqual(pick(costs.report({}, me).items.find((x) => x.case.number === sub.number)), ['repair', 'yes', 'unit', '2026-12-05']);
  assert.deepEqual(pick(costs.report({}, me).items.find((x) => x.case.number === own.number)), [null, null, null, null]);
  for (const [value, key] of [['Austausch oder Neuanschaffung', 'replacement'], ['Wartung', 'maintenance'], ['Schaden durch Mieter', 'tenant_damage']]) { await set({ work_kind: value }); assert.equal((await read()).work_kind, key); }
  await set({ work_kind: '', frequent_use: 'Nein', location: 'Gemeinschaftseigentum' });
  assert.deepEqual(pick(await read()), [null, 'no', 'common', '2026-12-05']);
});

test('a changed IBAN is only confirmed with "IBAN telefonisch bestätigt", also on the server', async () => {
  linked(12, { warnings: { last_iban: OTHER } });
  const c = make('payment', [12]);
  const s = (await page(`/cases/${c.number}/payment`)).body;
  const refused = await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: s.seen });
  assert.equal(refused.status, 409); assert.match(refused.body.error, /IBAN telefonisch bestätigt/);
  assert.equal((await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: s.seen, iban_checked: true })).body.confirmed, true);
  assert.ok(detail(c).events.some((e) => e.text.includes('IBAN telefonisch bestätigt')));
});
