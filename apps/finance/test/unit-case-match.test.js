'use strict';
/** Bank match with case payments (26.12.14): never an old or foreign booking, never a guess; their QR code and private ones. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-casematch-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
getDb();
const payments = require('../lib/payments');
const orders = require('../lib/case-orders');
const { matchBank } = require('../lib/payment-match');

const IBAN = 'DE02120300000000202051';
let n = 0;
function booking(on, cents, { text = '', counterparty = '', iban = IBAN, account = 'Giro' } = {}) {
  n += 1;
  return Number(getDb().prepare("INSERT INTO transactions (account, booked_on, amount_cents, text, counterparty, counterparty_iban, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-01')")
    .run(account, on, cents, text, counterparty, iban, `m${n}`).lastInsertRowid);
}
const at = (id, day) => getDb().prepare('UPDATE payments SET created_at = ? WHERE id = ?').run(`${day}T08:00:00.000Z`, id);
function caseOrder(ref, amount, { day = '2026-12-10', confirmed = true } = {}) {
  const id = orders.create({ source_ref: ref, payee: 'WEG Musterstraße', iban: IBAN, amount_cents: amount, reference: `${ref} Nachzahlung` }, 'x').order.id;
  at(id, day);
  if (confirmed) orders.setConfirmed(id, true);
  return id;
}
const reset = () => { getDb().exec('DELETE FROM payments; DELETE FROM transactions'); };
test.before(() => getDb().prepare("INSERT INTO accounts (name, scope, updated_at) VALUES ('Giro', 'haushalt', '2026-12-01')").run());

test('a case payment only takes bookings from the day it was made; unconfirmed ones only get a hint', () => {
  reset();
  const a = caseOrder('V000001', 1000); booking('2026-12-09', -1000);
  const b = caseOrder('V000002', 2000, { confirmed: false }); booking('2026-12-11', -2000);
  matchBank();
  assert.equal(payments.get(a).status, 'open');
  assert.deepEqual([payments.get(b).status, payments.get(b).match_hint], ['open', '2026-12-11']);
  orders.setConfirmed(b, true); matchBank();
  assert.deepEqual([payments.get(b).status, payments.get(b).match_hint], ['paid', null]);
});

test('the case number in the booking text decides; a foreign one excludes', () => {
  reset();
  const a = caseOrder('V000003', 5000); const b = caseOrder('V000004', 5000);
  booking('2026-12-12', -5000, { text: 'V000004 Nachzahlung' });
  booking('2026-12-12', -5000, { text: 'V000099 etwas anderes' });
  matchBank();
  assert.deepEqual([payments.get(a).status, payments.get(b).status], ['open', 'paid']);
});

test('several open payments fit one booking: nothing is marked, only the hint', () => {
  reset();
  const a = caseOrder('V000005', 700); const b = caseOrder('V000006', 700);
  booking('2026-12-12', -700);
  assert.equal(matchBank(), 0);
  assert.deepEqual([payments.get(a).match_hint, payments.get(b).match_hint], ['2026-12-12', '2026-12-12']);
});

test('paid by hand is connected to its booking first; a booking is never used twice', () => {
  reset();
  const a = caseOrder('V000007', 900); const tx = booking('2026-12-12', -900);
  payments.setStatus(a, 'paid', { on: '2026-12-12', by: 'x' });
  const b = caseOrder('V000008', 900);
  matchBank();
  assert.equal(payments.get(a).tx_id, tx);
  assert.equal(payments.get(b).status, 'open');
});

test('a normal invoice already paid before it was entered needs the invoice number in the booking', () => {
  reset();
  const add = (no) => { const id = payments.create({ source: 'manual', payee: 'Stadtwerke', iban: IBAN, amount_cents: 6100, invoice_no: no, invoice_on: '2026-12-01' }, 'x').id; at(id, '2026-12-20'); return id; };
  const a = add('R-2026-500'); booking('2026-12-05', -6100);
  matchBank();
  assert.equal(payments.get(a).status, 'open');
  booking('2026-12-06', -6100, { text: 'Rechnung R 2026 500' });
  matchBank();
  assert.equal(payments.get(a).status, 'paid');
});

test('paid before it was entered and no invoice number in the booking: stays open, with the hint; also for a case payment', () => {
  reset();
  const id = payments.create({ source: 'manual', payee: 'Stadtwerke', iban: IBAN, amount_cents: 1240, invoice_no: 'R-1240', invoice_on: '2026-12-01' }, 'x').id; at(id, '2026-12-20');
  const c = caseOrder('V000020', 2500);
  booking('2026-12-05', -1240, { text: 'Danke' }); booking('2026-12-05', -2500, { text: 'Hausgeld' });
  assert.equal(matchBank(), 0);
  assert.deepEqual([payments.get(id).status, payments.get(id).match_hint], ['open', '2026-12-05']);
  assert.deepEqual([payments.get(c).status, payments.get(c).match_hint], ['open', '2026-12-05']);
});

test('letting a linked invoice go: visible to all again and not confirmed', () => {
  reset();
  const id = payments.create({ source: 'upload', payee: 'Frei Muster', iban: IBAN, amount_cents: 555 }, 'x').id;
  orders.attach(id, 'V000021'); orders.setPrivate(id, 'erika@beispiel.de'); orders.setConfirmed(id, true);
  orders.detach(id);
  const row = getDb().prepare('SELECT case_ref, private_to, confirmed FROM payments WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { case_ref: null, private_to: null, confirmed: 0 });
});

test('an account chosen on the page of BH Finanzen is not replaced by a new preselection', () => {
  reset();
  getDb().prepare("INSERT OR IGNORE INTO accounts (name, scope, updated_at) VALUES ('Zweit', 'haushalt', '2026-12-01')").run();
  const id = caseOrder('V000022', 100);
  getDb().prepare("UPDATE payments SET paid_from_origin = 'payee' WHERE id = ?").run(id);
  payments.update(id, { paid_from: 'Zweit' });
  assert.equal(payments.get(id).paid_from_origin, null);
  orders.change(id, { payee: 'Andere WEG' });
  assert.equal(payments.get(id).paid_from, 'Zweit');
});

test('a case order names bank and IBAN of the account it is paid from', () => {
  reset();
  const db = getDb();
  db.prepare("INSERT INTO bank_sessions (session_id, aspsp, valid_until, status, created_by, created_at) VALUES ('s', 'Beispielbank', '2027-01-01', 'active', 'x', 'x')").run();
  db.prepare("INSERT INTO bank_accounts (uid, session_id, aspsp, iban, name, label, created_at) VALUES ('u', 's', 'Beispielbank', 'DE89370400440532013000', 'x', 'Giro', 'x')").run();
  const id = caseOrder('V000030', 100);
  payments.update(id, { paid_from: 'Giro' });
  const o = orders.get(id);
  assert.deepEqual([o.paid_from_bank, o.paid_from_iban], ['Beispielbank', 'DE89370400440532013000']);
});

test('the page gives no code for a case payment; a private one is only there for who made the case', async (ctx) => {
  reset();
  const t = await startApp();
  ctx.after(() => t.close());
  const as = (email, url) => t.call(`/api${url}`, { as: email, role: 'admin' });
  const id = caseOrder('V000009', 400);
  assert.equal((await as('admin@beispiel.de', `/payments/${id}/qr.svg`)).status, 409);
  orders.setPrivate(id, 'erika@beispiel.de');
  assert.equal((await as('max@beispiel.de', `/payments/${id}`)).status, 404);
  assert.equal((await (await as('max@beispiel.de', '/payments')).json()).items.length, 0);
  assert.equal((await as('erika@beispiel.de', `/payments/${id}`)).status, 200);
});
