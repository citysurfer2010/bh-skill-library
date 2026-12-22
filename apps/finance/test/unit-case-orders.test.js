'use strict';
/** What BH Vorgänge asks BH Finanzen for (26.12.14): bookings and accounts for costs, one payment order per case with its QR code. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-caseorders-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
getDb();
const payments = require('../lib/payments');

const IBAN = 'DE02120300000000202051'; // public example IBAN
const OTHER = 'DE89370400440532013000'; // public example IBAN
const SECRET = 'k'.repeat(40);
const HEAD = { 'x-act-as-secret': SECRET, 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' };

let t;
test.before(async () => {
  const file = path.join(process.env.DATA_DIR, 'act-as'); fs.writeFileSync(file, SECRET); process.env.BH_ACT_AS_FILE = file;
  t = await startApp();
  const tx = getDb().prepare('INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  tx.run('Hauskonto', '2026-12-10', -30000, 'Muster Sanitär', 'Abschlag', 'h1', '2026-12-10');
  tx.run('Hauskonto', '2026-12-01', -20000, 'Irgendwer', 'x', 'h2', '2026-12-01');
  tx.run('Hauskonto', '2026-07-01', -20000, 'Irgendwer', 'zu alt', 'h3', '2026-07-01');
  tx.run('Hauskonto', '2026-12-05', 5000, 'Versicherung Beispiel', 'Erstattung', 'h4', '2026-12-05');
  tx.run('Hauskonto', '2026-12-06', -99000, 'Fremd GmbH', 'x', 'h5', '2026-12-06');
});
test.after(async () => { await t.close(); delete process.env.BH_ACT_AS_FILE; });

const api = async (url, { method = 'GET', body, headers = HEAD } = {}) => {
  const r = await t.call(`/api/external/payments${url}`, { method, body, headers });
  return { status: r.status, type: r.headers.get('content-type'), body: (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text() };
};
const order = (source_ref, extra = {}) => ({ source_ref, title: `Vorgang ${source_ref}`, payee: 'Muster Sanitär', iban: IBAN, amount_cents: 30000, reference: `${source_ref} Reparatur`, ...extra });

test('bookings: same amount or payee, 60 days around the date, money out or back by the sign', async () => {
  const hits = (await api('/bookings?amount_cents=20000&around=2026-12-08&payee=Muster+Sanit%C3%A4r')).body.items;
  assert.deepEqual(hits.map((b) => b.amount_cents), [-20000, -30000], 'equal amount first, then the payee; not the old one, not the stranger');
  assert.deepEqual((await api('/bookings?amount_cents=-5000&around=2026-12-08')).body.items.map((b) => b.amount_cents), [5000]);
  assert.equal((await api(`/bookings/${hits[0].id}`)).body.account, 'Hauskonto');
  assert.equal((await api('/bookings/999')).status, 404);
  assert.equal((await api('/bookings?amount_cents=0&around=x')).status, 400);
  getDb().prepare("INSERT OR IGNORE INTO accounts (name, scope, updated_at) VALUES ('Hauskonto', 'immobilien', '2026-12-01')").run();
  assert.ok((await api('/accounts')).body.items.includes('Hauskonto'));
});

test('order: made once per case, shown with its QR code, changed only while open, paid with the day', async () => {
  const made = await api('/orders', { method: 'POST', body: order('V000001') });
  assert.equal(made.status, 201); assert.equal(made.body.source, 'case'); assert.deepEqual(made.body.qr_missing, []);
  const again = await api('/orders', { method: 'POST', body: order('V000001', { amount_cents: 1 }) });
  assert.equal(again.body.id, made.body.id); assert.equal(again.body.amount_cents, 30000);
  const id = made.body.id;
  const qr = await api(`/orders/${id}/qr.svg`);
  assert.equal(qr.status, 200); assert.match(qr.type, /image\/svg/); assert.match(qr.body, /^<svg/);
  assert.equal((await api(`/orders/${id}`, { method: 'PATCH', body: { amount_cents: 31000 } })).body.amount_cents, 31000);
  assert.equal((await api(`/orders/${id}`, { method: 'PATCH', body: { iban: 'DE00' } })).status, 400);
  const paid = await api(`/orders/${id}/status`, { method: 'POST', body: { status: 'paid', on: '2026-12-12' } });
  assert.deepEqual([paid.body.status, paid.body.paid_on, paid.body.paid_by], ['paid', '2026-12-12', 'admin@beispiel.de']);
  assert.equal((await api(`/orders/${id}/qr.svg`)).status, 409, 'a paid order shows no code any more');
  assert.equal((await api(`/orders/${id}`, { method: 'PATCH', body: { amount_cents: 1 } })).status, 409);
});

test('order: warns on another IBAN of the same payee and on the same IBAN and amount within 60 days', async () => {
  const b = await api('/orders', { method: 'POST', body: order('V000002', { iban: OTHER, amount_cents: 700 }) });
  assert.equal(b.body.warnings.last_iban, IBAN);
  const c = await api('/orders', { method: 'POST', body: order('V000003', { iban: OTHER, amount_cents: 700 }) });
  assert.equal(c.body.warnings.same_as.source_ref, 'V000002');
});

test('bank match marks the order, only case orders are reachable, only apps of the platform', async () => {
  const d = await api('/orders', { method: 'POST', body: order('V000004', { amount_cents: 99000, payee: 'Fremd GmbH', invoice_on: '2026-12-20' }) });
  assert.equal((await api(`/orders/${d.body.id}`)).body.status, 'open', 'a booking before the order does not count');
  await api(`/orders/${d.body.id}/confirm`, { method: 'POST', body: { confirmed: true } });
  getDb().prepare('INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('Hauskonto', new Date().toISOString().slice(0, 10), -99000, 'Fremd GmbH', 'V000004 Reparatur', 'h9', '2026-12-22');
  assert.equal((await api(`/orders/${d.body.id}`)).body.paid_by, 'Kontoabgleich');
  const mail = payments.create({ source: 'mail', source_ref: 'm-1', payee: 'Geheim', iban: IBAN, amount_cents: 1 }, 'admin@beispiel.de');
  assert.equal((await api(`/orders/${mail.id}`)).status, 404);
  assert.equal((await api('/orders/1', { headers: {} })).status, 401);
  assert.equal((await api('/orders/1', { headers: { ...HEAD, 'x-act-as-role': 'user', 'x-act-as-email': 'gast@beispiel.de' } })).status, 403);
  assert.equal((await api('/orders', { method: 'POST', body: { title: 'x' } })).status, 400);
});

test('suggestions: payee and IBAN from the last booking; an open invoice can be linked to a case and let go again', async () => {
  const db = getDb();
  db.prepare("INSERT INTO estate_units (unit_key, address, unit) VALUES ('we-1', 'Musterstraße 3a', 'WE 1')").run();
  const tx = db.prepare('INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at, counterparty_iban) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  tx.run('Hauskonto', '2026-10-01', -25000, 'WEG Musterstraße 3a', 'Hausgeld', 's1', '2026-10-01', IBAN);
  tx.run('Hauskonto', '2026-11-01', -25000, 'WEG Musterstraße 3a', 'Hausgeld', 's2', '2026-11-01', OTHER);
  const hoa = (await api('/suggestions?reason=hoa_backpayment&unit=we-1')).body.payees;
  assert.deepEqual(hoa.map((p) => [p.payee, p.iban, p.booked_on]), [['WEG Musterstraße 3a', OTHER, '2026-11-01'], ['WEG Musterstraße 3a', IBAN, '2026-10-01']]);
  assert.deepEqual((await api('/suggestions?reason=property_tax&unit=we-1')).body.payees, []);
  assert.equal((await api('/suggestions?payee=WEG+Musterstra%C3%9Fe')).body.payees[0].iban, OTHER);

  const invoice = payments.create({ source: 'upload', payee: 'WEG Musterstraße 3a', iban: OTHER, amount_cents: 41200, reference: 'Nachzahlung 2025' }, 'x');
  const open = (await api(`/suggestions?amount_cents=41200&iban=${OTHER}`)).body.open;
  assert.equal(open[0].id, invoice.id); assert.equal(open[0].same, true);
  assert.equal((await api(`/orders/${invoice.id}`)).status, 404);
  const linked = await api(`/orders/${invoice.id}/attach`, { method: 'POST', body: { source_ref: 'V000002' } });
  assert.equal(linked.status, 200); assert.equal(linked.body.reference, 'Nachzahlung 2025');
  assert.equal((await api(`/orders/${invoice.id}/attach`, { method: 'POST', body: { source_ref: 'V000003' } })).status, 409);
  assert.equal((await api(`/orders/${invoice.id}`, { method: 'PATCH', body: { amount_cents: 1 } })).status, 409, 'an invoice is changed in BH Finanzen');
  assert.equal((await api(`/orders/${invoice.id}/detach`, { method: 'POST' })).status, 200);
  assert.equal((await api(`/orders/${invoice.id}`)).status, 404);
  assert.equal(payments.get(invoice.id).status, 'open');
});

test('account of a payment: preselected (flat, payee, default), changeable while open, the bank match says which it really was', async () => {
  const db = getDb();
  const acc = db.prepare('INSERT OR IGNORE INTO accounts (name, scope, updated_at) VALUES (?, ?, ?)');
  acc.run('Privatkonto', 'haushalt', '2026-12-01'); acc.run('Zweitkonto', 'haushalt', '2026-12-01'); acc.run('Musterstraße 3a WE 1', 'immobilien', '2026-12-01');
  const make = async (ref, extra) => (await api('/orders', { method: 'POST', body: order(ref, { payee: 'Neu Empfänger', amount_cents: 7000, ...extra }) })).body;
  const first = await make('V000101');
  assert.deepEqual([first.paid_from, first.paid_from_origin], ['Privatkonto', 'default']);
  const flat = await make('V000102', { unit_hint: 'we-1', amount_cents: 7100 });
  assert.deepEqual([flat.paid_from, flat.paid_from_origin], ['Musterstraße 3a WE 1', 'unit']);
  const moved = await api(`/orders/${first.id}/account`, { method: 'POST', body: { paid_from: 'Zweitkonto' } });
  assert.deepEqual([moved.body.paid_from, moved.body.paid_from_origin, moved.body.amount_cents, moved.body.iban], ['Zweitkonto', null, 7000, IBAN]);
  assert.equal((await api(`/orders/${first.id}/account`, { method: 'POST', body: { paid_from: 'Nirgends' } })).status, 400);
  await api(`/orders/${first.id}/status`, { method: 'POST', body: { status: 'paid', on: '2026-12-12' } });
  assert.equal((await api(`/orders/${first.id}/account`, { method: 'POST', body: { paid_from: 'Privatkonto' } })).status, 409);
  const again = await make('V000103', { amount_cents: 7200 });
  assert.deepEqual([again.paid_from, again.paid_from_origin], ['Zweitkonto', 'payee']);
  assert.deepEqual((await api(`/order-accounts?ids=${first.id},${flat.id},999999`)).body.items.map((x) => x.paid_from), ['Zweitkonto', 'Musterstraße 3a WE 1']);
  db.prepare('INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at, counterparty_iban) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('Privatkonto', new Date().toISOString().slice(0, 10), -7200, 'Neu Empfänger', again.reference, 'acc1', '2026-12-22', IBAN);
  await api(`/orders/${again.id}/confirm`, { method: 'POST', body: { confirmed: true } });
  const matched = (await api(`/orders/${again.id}`)).body;
  assert.deepEqual([matched.status, matched.paid_from, matched.paid_from_origin, matched.paid_from_planned], ['paid', 'Privatkonto', 'bank', 'Zweitkonto']);
});
