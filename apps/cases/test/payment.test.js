'use strict';
/** Payment of a case: prepared once in BH Finanzen, QR only after a person confirmed, changes take that away, paid updates costs and status. */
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
const { paymentReference, subjectFor } = require('../lib/subject');

const IBAN = 'DE02120300000000202051'; // public example IBAN
const me = { email: 'erika@beispiel.de', role: 'admin' };
let order = null; let warnings = {}; let stubs; let t;
const invoice = { id: 12, status: 'open', source: 'upload', qr_missing: [], paid_on: null, payee: 'WEG Musterstraße 3a', iban: IBAN, amount_cents: 41200, reference: 'Nachzahlung 2025' };
function finance(c) {
  if (c.path === '/payments/suggestions') return { payees: [{ payee: 'WEG Musterstraße 3a', iban: IBAN, booked_on: '2026-11-01', amount_cents: 25000 }], open: [] };
  if (c.path === '/payments/orders/12' || c.path === '/payments/orders/12/attach' || c.path === '/payments/orders/12/detach') return { ...invoice };
  if (c.path === '/contacts/C000003') return { number: 'C000003', name: 'Muster Sanitär', iban: IBAN, bic: '' };
  if (c.path === '/payments/orders' && c.method === 'POST') { order = { id: 11, status: 'open', qr_missing: [], paid_on: null, paid_from: 'Hauskonto', ...c.body }; return { ...order, warnings }; }
  if (c.path === '/payments/orders/11/account') { order = { ...order, paid_from: c.body.paid_from, paid_from_origin: null }; return { ...order, warnings }; }
  if (c.path === '/payments/order-accounts') return { items: [{ id: 11, paid_from: order?.paid_from || null }] };
  if (c.method === 'POST' && /\/orders\/1[12]\/(confirm|private)$/.test(c.path)) return { ...order, warnings };
  if (c.path === '/payments/orders/11/qr.svg') return { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
  if (c.path === '/payments/orders/11/status') { order = { ...order, status: c.body.status, paid_on: c.body.on, paid_from: c.body.from || 'Hauskonto' }; return { ...order, warnings }; }
  if (c.path === '/payments/orders/11') { if (c.method === 'PATCH') order = { ...order, ...c.body }; return { ...order, warnings }; }
  return null;
}
before(async () => { stubs = await startStubs(finance); t = await startApp(); });
after(async () => { await t.close(); await stubs.close(); closeDb(); });
beforeEach(() => { order = null; warnings = {}; });

const make = (extra = {}) => cases.create({ title: 'Guthaben auszahlen', type: 'payment', assignee_kind: 'me', ...extra }, me);
const page = (url, method = 'GET', body) => t.call(`/api${url}`, { method, body, as: me.email, role: 'admin' });
const tool = (url, method = 'GET', body) => t.call(`/api/external${url}`, { method, body, headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } });
const json = async (p) => { const r = await p; return { status: r.status, body: await r.json() }; };
const prepare = (c, extra = {}) => json(tool(`/cases/${c.number}/payment`, 'PUT', { payee: { ref: 'C000003', label: 'Muster Sanitär' }, amount_cents: 30000, reason: 'invoice', ...extra }));

test('reference and subject carry the case number once; the reference fits into 140 characters', () => {
  assert.equal(paymentReference('V000123', 'Rechnung Maler'), 'V000123 Rechnung Maler');
  assert.equal(paymentReference('V000123', 'V000123 Rechnung'), 'V000123 Rechnung');
  const long = paymentReference('V000123', 'x'.repeat(300));
  assert.equal(long.length, 140); assert.ok(long.startsWith('V000123 x'));
  assert.equal(subjectFor('Kündigung Ihrer Wohnung', 'V000123'), 'Kündigung Ihrer Wohnung [V000123]');
  assert.equal(subjectFor('Kündigung Ihrer Wohnung [V000123]', 'V000123'), 'Kündigung Ihrer Wohnung [V000123]');
  assert.equal(subjectFor('V000123 Frage [V000123]', 'V000123'), 'Frage [V000123]');
  assert.equal(subjectFor('a\nb', 'V000123'), 'a b [V000123]');
});

test('prepare: once in BH Finanzen with the number, IBAN from the contact, status goes to approval, no code yet', async () => {
  const c = make();
  const { status, body } = await prepare(c);
  assert.equal(status, 200);
  assert.equal(body.order.iban, IBAN); assert.equal(body.order.reference, `${c.number} Guthaben auszahlen`); assert.equal(body.confirmed, false); assert.equal(body.reason, 'invoice');
  const made = stubs.calls.find((x) => x.method === 'POST' && x.path === '/payments/orders');
  assert.equal(made.body.source_ref, c.number);
  assert.equal(view.detail(load(c.number, me), me).status, 'approval');
  await prepare(c, { amount_cents: 31000 });
  assert.equal(stubs.calls.filter((x) => x.method === 'POST' && x.path === '/payments/orders' && x.body.source_ref === c.number).length, 1);
  assert.equal((await json(page(`/cases/${c.number}/payment/qr`))).status, 409);
});

test('a private case never puts its title into the reference', async () => {
  const c = make({ private: true, title: 'Sehr geheim' });
  assert.equal((await prepare(c, { reason: 'refund' })).body.order.reference, `${c.number} Erstattung`);
});

test('confirm only in the browser, on what was seen; a change of IBAN, amount or payee takes it away', async () => {
  const c = make(); const first = (await prepare(c)).body;
  assert.equal((await json(tool(`/cases/${c.number}/payment/confirm`, 'POST', { seen: first.seen }))).status, 403);
  assert.equal((await json(page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: 'veraltet' }))).status, 409);
  const ok = (await json(page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: first.seen }))).body;
  assert.equal(ok.confirmed, true);
  assert.match((await json(page(`/cases/${c.number}/payment/qr`))).body.svg, /^<svg/);
  // changed in BH Finanzen itself: the confirmation is gone too
  order.amount_cents = 30001;
  assert.equal((await json(tool(`/cases/${c.number}/payment`))).body.confirmed, false);
  assert.equal((await json(page(`/cases/${c.number}/payment/qr`))).status, 409);
});

test('paid: a person marks it; the cost row and the status follow; no code any more', async () => {
  const c = make({ type: 'payment' });
  const row = costs.add(c.number, { description: 'Maler', amount_cents: 30000 }, me).costs.items[0];
  const p = (await prepare(c, { cost_id: row.id })).body;
  assert.equal((await json(page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20' }))).status, 409, 'not before the confirmation');
  await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: p.seen });
  assert.equal((await json(tool(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20' }))).status, 403);
  const done = (await json(page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20', from: 'Hauskonto' }))).body;
  assert.equal(done.order.status, 'paid');
  const d = view.detail(load(c.number, me), me);
  assert.deepEqual([d.costs.items[0].paid_on, d.costs.items[0].account, d.phase], ['2026-12-20', 'Hauskonto', 'done']);
  assert.equal((await json(page(`/cases/${c.number}/payment/qr`))).status, 409);
});

test('recognised by the bank match: seen when the case is read; warnings are passed on', async () => {
  const c = make(); await prepare(c);
  warnings = { last_iban: 'DE89370400440532013000' };
  assert.equal((await json(tool(`/cases/${c.number}/payment`))).body.order.warnings.last_iban, 'DE89370400440532013000');
  order = { ...order, status: 'paid', paid_on: '2026-12-21', paid_from: 'Hauskonto' };
  await tool(`/cases/${c.number}/payment`);
  assert.equal(view.detail(load(c.number, me), me).status, 'done');
});

test('without BH Finanzen there is a clear message', async () => {
  const c = make();
  const keep = process.env.BH_FINANCE_URL; process.env.BH_FINANCE_URL = 'http://127.0.0.1:9';
  const r = await prepare(c, { payee: 'Jemand', iban: IBAN });
  process.env.BH_FINANCE_URL = keep;
  assert.deepEqual([r.status, r.body.error], [502, 'BH Finanzen ist gerade nicht erreichbar']);
});

test('Nachzahlung Hausgeld: suggestions from BH Finanzen, an open invoice is linked instead of a second one, discarding only lets it go', async () => {
  const c = make({ title: 'Nachzahlung Hausgeld 2025' });
  const reasons = (await json(page(`/cases/${c.number}/payment`))).body.reasons;
  assert.equal(reasons.hoa_backpayment, 'Nachzahlung Hausgeld'); assert.equal(reasons.property_tax, 'Grundsteuer');
  stubs.calls.length = 0;
  const s = await json(tool(`/cases/${c.number}/payment/suggestions?reason=hoa_backpayment&amount_cents=41200`));
  assert.equal(s.status, 200); assert.equal(s.body.payees[0].booked_on, '2026-11-01');
  assert.deepEqual(stubs.calls.find((x) => x.path === '/payments/suggestions').query, { reason: 'hoa_backpayment', amount_cents: '41200' });

  const linked = await json(tool(`/cases/${c.number}/payment/link`, 'POST', { finance_id: 12, reason: 'hoa_backpayment' }));
  assert.equal(linked.status, 200); assert.equal(linked.body.linked, true); assert.equal(linked.body.confirmed, false); assert.equal(linked.body.order.reference, 'Nachzahlung 2025');
  assert.equal(view.detail(load(c.number, me), me).status, 'approval');
  assert.equal((await prepare(c, { amount_cents: 41200 })).status, 409);
  assert.equal((await json(tool(`/cases/${c.number}/payment/link`, 'POST', { finance_id: 12 }))).status, 409);
  assert.equal((await json(page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: linked.body.seen }))).body.confirmed, true);
  await json(page(`/cases/${c.number}/payment/cancel`, 'POST', {}));
  assert.ok(stubs.calls.some((x) => x.path === '/payments/orders/12/detach'));
  assert.ok(!stubs.calls.some((x) => x.path === '/payments/orders/12/status'), 'the invoice itself stays open');
  assert.equal((await json(page(`/cases/${c.number}/payment`))).body.order, null);
});

test('account: changing it keeps the confirmation and the data, is in the history, shows in the list; no QR without one', async () => {
  const c = make();
  await prepare(c);
  order = { ...order, paid_from: null };
  const first = (await json(page(`/cases/${c.number}/payment`))).body;
  assert.equal((await json(page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: first.seen }))).body.confirmed, true);
  assert.equal((await json(page(`/cases/${c.number}/payment/qr`))).status, 409, 'no account chosen');
  const changed = await json(tool(`/cases/${c.number}/payment/account`, 'PUT', { paid_from: 'Mietkonto' }));
  assert.equal(changed.status, 200);
  assert.deepEqual([changed.body.confirmed, changed.body.seen, changed.body.order.paid_from], [true, first.seen, 'Mietkonto']);
  assert.deepEqual(stubs.calls.filter((x) => x.path === '/payments/orders/11/account').at(-1).body, { paid_from: 'Mietkonto' });
  assert.equal((await json(page(`/cases/${c.number}/payment/qr`))).status, 200);
  assert.ok(view.detail(load(c.number, me), me).events.some((e) => e.text === 'Zahlen von: Mietkonto'));
  const listed = (await json(page('/cases?type=payment'))).body.items.find((x) => x.number === c.number);
  assert.equal(listed.pay_from, 'Mietkonto');
  assert.equal((await json(tool(`/cases/${c.number}/payment/account`, 'PUT', {}))).status, 400);
  order = { ...order, status: 'paid', paid_on: '2026-12-20', paid_from: 'Hauskonto', paid_from_origin: 'bank', paid_from_planned: 'Mietkonto' };
  await json(page(`/cases/${c.number}/payment`));
  assert.ok(view.detail(load(c.number, me), me).events.some((e) => /von Konto Hauskonto \(vorgesehen war Mietkonto\)/.test(e.text)));
  assert.equal((await json(tool(`/cases/${c.number}/payment/account`, 'PUT', { paid_from: 'Mietkonto' }))).status, 409);
});
