'use strict';
/** Rules around a payment: deleted or "not to pay", closing with an open one, costs and bookings, tools, private cases, custom types. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const costs = require('../lib/costs');
const view = require('../lib/view');
const types = require('../lib/types');
const mail = require('../lib/mail');
const gateway = require('../lib/gateway');
const { load } = require('../lib/access');
const { getDb, closeDb } = require('../lib/db');

const IBAN = 'DE02120300000000202051';
const me = { email: 'erika@beispiel.de', role: 'admin' };
let orders; let next; let booking; let stubs; let t;
function finance(c) {
  if (c.path === '/contacts/C000003') return { number: 'C000003', name: 'Muster Sanitär', iban: IBAN, bic: '' };
  if (c.path === '/payments/bookings/7') return booking;
  if (c.path === '/payments/bookings') return { items: [booking] };
  if (c.path === '/payments/orders' && c.method === 'POST') { next += 1; orders.set(next, { id: next, source: 'case', status: 'open', qr_missing: [], paid_on: null, paid_from: 'Hauskonto', invoice_no: '', ...c.body }); return { ...orders.get(next) }; }
  const m = /^\/payments\/orders\/(\d+)(?:\/(\w+)(?:\.svg)?)?$/.exec(c.path);
  if (!m || !orders.has(Number(m[1]))) return { status: 404, error: 'Zahlung nicht gefunden' };
  const o = orders.get(Number(m[1]));
  if (m[2] === 'qr') return { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
  if (m[2] === 'status') Object.assign(o, { status: c.body.status, paid_on: c.body.on || null, tx_id: c.body.tx_id });
  else if (m[2] === 'confirm') o.confirmed = c.body.confirmed;
  else if (m[2] === 'private') o.private_to = c.body.email || null;
  else if (c.method === 'PATCH') Object.assign(o, c.body);
  return { ...o };
}
before(async () => { stubs = await startStubs(finance); t = await startApp(); });
after(async () => { await t.close(); await stubs.close(); closeDb(); });
beforeEach(() => { orders = new Map(); next = next || 20; booking = { id: 7, booked_on: '2026-12-10', amount_cents: -30000, account: 'Hauskonto', counterparty: 'Muster Sanitär', payments: [] }; });

const make = (extra = {}) => cases.create({ title: 'Rechnung', type: 'payment', assignee_kind: 'me', ...extra }, me);
const json = async (p) => { const r = await p; return { status: r.status, body: await r.json() }; };
const page = (url, method = 'GET', body) => json(t.call(`/api${url}`, { method, body, as: me.email, role: 'admin' }));
const tool = (url, method = 'GET', body) => json(t.call(`/api/external${url}`, { method, body, headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } }));
const prepare = (c, extra = {}) => page(`/cases/${c.number}/payment`, 'PUT', { payee: { ref: 'C000003' }, amount_cents: 30000, ...extra });
const version = (c) => view.detail(load(c.number, me), me).version;

test('deleted or "not to pay" in BH Finanzen is like no payment: it can be prepared again', async () => {
  const c = make(); const first = (await prepare(c)).body.order.id;
  orders.get(first).status = 'cancelled';
  assert.equal((await page(`/cases/${c.number}/payment`)).body.order, null);
  const second = (await prepare(c)).body.order.id;
  orders.delete(second);
  assert.equal((await page(`/cases/${c.number}/payment`)).body.order, null);
  assert.equal((await prepare(c)).status, 200);
});

test('removing the cost row a payment was for clears it there', async () => {
  const c = make(); costs.add(c.number, { description: 'Arbeit', amount_cents: 30000 }, me);
  const id = view.detail(load(c.number, me), me).costs.items[0].id;
  await prepare(c, { cost_id: id });
  costs.remove(c.number, id, me);
  assert.equal((await page(`/cases/${c.number}/payment`)).body.cost_id, null);
});

test('closing with an open payment asks in the browser; a tool cannot say yes; a closed case has no code', async () => {
  const c = make(); const made = (await prepare(c)).body;
  await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: made.seen });
  assert.equal(orders.get(made.order.id).confirmed, true);
  for (const status of ['done', 'cancelled']) {
    const ask = await page(`/cases/${c.number}`, 'PATCH', { version: version(c), status, close_reason: 'x' });
    assert.deepEqual([ask.status, ask.body.code], [409, 'open_payment']);
    assert.equal((await tool(`/cases/${c.number}`, 'PATCH', { version: version(c), status, close_reason: 'x', keep_open_payment: true })).status, 409);
  }
  assert.equal((await page(`/cases/${c.number}`, 'PATCH', { version: version(c), status: 'done', keep_open_payment: true })).status, 200);
  assert.equal((await page(`/cases/${c.number}/payment/qr`)).status, 409);
});

test('a tool cannot say that a cost row is paid', async () => {
  const c = make();
  assert.equal((await tool(`/cases/${c.number}/costs`, 'POST', { description: 'a', amount_cents: 1, paid_on: '2026-12-01' })).status, 400);
  assert.equal((await tool(`/cases/${c.number}/costs`, 'POST', { description: 'a', amount_cents: 1 })).status, 201 - 1);
});

test('assigning the booking to the cost row settles its open payment too', async () => {
  const c = make(); costs.add(c.number, { description: 'Arbeit', amount_cents: 30000 }, me);
  const id = view.detail(load(c.number, me), me).costs.items[0].id;
  const made = (await prepare(c, { cost_id: id })).body;
  assert.equal((await page(`/cases/${c.number}/costs/${id}/booking`, 'PUT', { tx_id: 7 })).status, 200);
  assert.deepEqual([orders.get(made.order.id).status, orders.get(made.order.id).tx_id], ['paid', 7]);
});

test('money of a booking that already paid another order is not free for a cost row', async () => {
  const c = make(); costs.add(c.number, { description: 'Arbeit', amount_cents: 30000 }, me);
  const id = view.detail(load(c.number, me), me).costs.items[0].id;
  booking = { ...booking, payments: [{ id: 999, amount_cents: 30000 }] };
  assert.equal((await page(`/cases/${c.number}/costs/${id}/bookings`)).body.items.length, 0);
  assert.equal(stubs.calls.filter((x) => x.path === '/payments/bookings').at(-1).query.days, '180', 'a bill paid after more than two months is found too');
  assert.equal((await page(`/cases/${c.number}/costs/${id}/booking`, 'PUT', { tx_id: 7 })).status, 409);
});

test('the payment of a private case is marked private in BH Finanzen, also when the case turns private later', async () => {
  const c = make(); const made = (await prepare(c)).body;
  assert.equal(orders.get(made.order.id).private_to, undefined);
  await page(`/cases/${c.number}`, 'PATCH', { version: version(c), private: true });
  assert.equal(orders.get(made.order.id).private_to, me.email);
});

test('the invoice number is part of what a person confirms', async () => {
  const c = make(); const made = (await prepare(c)).body;
  await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: made.seen });
  orders.get(made.order.id).invoice_no = 'R-9';
  assert.equal((await page(`/cases/${c.number}/payment`)).body.confirmed, false);
});

test('a type of one\'s own without a group counts as "Sonstiges"', () => {
  types.save('eigen', { label: 'Eigen', statuses: ['open', 'in_progress', 'waiting', 'done'].map((k) => ({ key: k, label: k, phase: k })) });
  getDb().prepare("UPDATE case_types SET grp = '' WHERE key = 'eigen'").run();
  assert.equal(types.get('eigen').group, 'Sonstiges');
});

test('a number in brackets is certain, a free-standing one only possibly this case', async () => {
  const c = make();
  gateway.setRpc(async () => ({ content: [{ type: 'text', text: [`ID: a | Von: x@beispiel.de | Betreff: Frage [${c.number}] | 2026-12-01 | Thread: t`, `ID: b | Von: x@beispiel.de | Betreff: Vertrag ${c.number} | 2026-12-01 | Thread: t`].join('\n') }] }));
  assert.deepEqual((await mail.list(c.number, { ...me, via: 'web' })).items.map((m) => m.sure), [true, false]);
  gateway.setRpc();
});
