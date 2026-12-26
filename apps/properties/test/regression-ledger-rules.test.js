'use strict';
/** Review of the tenant accounts, rules: utility statements, deadline, hints, reductions, opening balance. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const payments = require('../lib/ledger-payments');
const settings = require('../lib/ledger-account-settings');
const bookings = require('../lib/ledger-bookings');
const view = require('../lib/ledger-view');
const { noticesOf } = require('../lib/ledger-notices');

before(x.startBank);
after(x.stopBank);
const booked = (t, now) => { x.sollstellung(t, now); return t; };
const cash = (t, booked_on, amount_cents) => payments.manual({ agreement: t.number, booked_on, amount_cents, method: 'cash' }, x.me);
const year2024 = (more) => booked(x.tenancy({ start: '2024-01-01', end: '2024-12-31', ...more }));
const codes = (t) => view.account(t.number).notices.map((n) => n.code);
const book = (t, input) => bookings.book(t.number, input, x.me);

/** A released statement of 2024 → sets further fields. */
function statement(t, { result, revision = 1, paid = null, line = null, ...more }) {
  const id = Number(x.db.run(`INSERT INTO utility_statement (agreement, period_from, period_to, status, revision, result_cents, repairs_only, paid_override_cents, created_by, created_at, updated_by, updated_at)
    VALUES (?, '2024-01-01', '2024-12-31', 'draft', ?, ?, 0, ?, 'x', 'x', 'x', 'x')`, t.row().id, revision, result, paid).lastInsertRowid);
  if (line !== null) x.db.run("INSERT INTO utility_line (utility_statement, position, kind, label, amount_cents, created_by, created_at, updated_by, updated_at) VALUES (?, 1, 'prepayment', 'Tatsächlich gezahlte Vorauszahlungen', ?, 'x', 'x', 'x', 'x')", id, -line);
  const set = (v) => x.db.run(`UPDATE utility_statement SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(v), id);
  set({ number: `NK-${String(id).padStart(4, '0')}`, status: 'released', ...more });
  x.sollstellung(t);
  return set;
}
const march = { sent_on: '2025-03-01', received_on: '2025-03-03' };

test('4 mit gezahlten Vorauszahlungen abgerechnet: offene Vorauszahlungen werden nicht doppelt verlangt', () => {
  for (const how of [{ paid: 275000 }, { line: 275000 }]) {
    const t = year2024();
    cash(t, '2024-11-05', 95000 * 12 - 25000);
    assert.equal(x.state(t).balance, 25000);
    statement(t, { result: 35000, ...how, ...march });
    // 700,00 Kaltmiete und 350,00 Nachzahlung
    assert.equal(x.state(t).balance, 25000 + 35000 - 25000);
    assert.equal(x.state(t).items.filter((i) => i.kind === 'advance_offset').reduce((s, i) => s + i.amount_cents, 0), -25000);
    assert.equal(x.sollstellung(t).created, 0);
  }
  const u = year2024();
  cash(u, '2024-11-05', 95000 * 11);
  statement(u, { result: 310000 - 275000, paid: 275000, ...march });
  assert.equal(x.state(u).balance, 70000 + 35000);
  const scheduled = year2024();
  statement(scheduled, { result: 10000, ...march });
  assert.equal(x.state(scheduled).items.some((i) => i.kind === 'advance_offset'), false);
});

test('6 Korrektur nach Buchungsbeginn: die frühere Fassung steckt im Anfangssaldo', () => {
  const t = x.tenancy({ start: '2024-01-01', end: '2025-12-31' });
  statement(t, { result: 20000, sent_on: '2025-03-01', received_on: '2025-03-03' });
  settings.save(t.number, { version: 0, ledger_from: '2025-12', opening_cents: 20000, opening_note: 'Abrechnung 2024' }, x.me);
  statement(t, { result: 18000, revision: 2, sent_on: '2025-12-10', received_on: '2025-12-12' });
  assert.equal(x.state(t).balance, 95000 + 18000);
});

test('7 nach Ablauf der Frist wird nichts gegen den Mieter gebucht, nur gemeldet', () => {
  const late = { sent_on: '2026-03-01', received_on: '2026-03-03' };
  for (const [first, second] of [[20000, 30000], [-20000, -5000]]) {
    const t = year2024({ end: '2024-01-31' });
    const before_ = x.state(t).balance;
    statement(t, { result: first, sent_on: '2025-06-01', received_on: '2025-06-03' });
    statement(t, { result: second, revision: 2, ...late });
    assert.equal(x.state(t).balance - before_, first);
    assert.ok(codes(t).includes('statement_late'));
  }
});

test('10 § 543 rechnet mit der vereinbarten vollen Monatsmiete', () => {
  const t = booked(x.tenancy({ end: null, cold: 100000, service: 0, heating: 0 }), '2025-03-20');
  book(t, { type: 'reduction', from: '2025-01-01', percent: 50, reason: 'x' });
  cash(t, '2025-01-03', 50000);
  const of = (u) => noticesOf(u.row(), x.state(u, '2025-03-20'), '2025-03-20').map((n) => n.code);
  assert.ok(!of(t).includes('termination_level'));
  const out = booked(x.tenancy({ end: '2025-03-05', cold: 100000, service: 0, heating: 0 }), '2025-03-20');
  cash(out, '2025-01-03', 160000);
  assert.ok(!of(out).includes('arrears') && !of(out).includes('termination_level'));
});

test('12 verspätete Abrechnung von Hand buchbar, aber nur mit Grund', () => {
  const t = year2024({ end: '2024-01-31' });
  statement(t, { result: 20000, sent_on: '2026-03-01', received_on: '2026-03-03' });
  const input = { type: 'utility_back', year: 2024, amount_cents: 20000, due_on: '2026-04-02' };
  assert.throws(() => book(t, input), /Grund/);
  book(t, { ...input, reason: 'Mieter erkennt an' });
  const u = year2024({ end: '2024-01-31' });
  statement(u, { result: 20000, ...march });
  assert.throws(() => book(u, { ...input, reason: 'x' }), /von selbst/);
});

test('13 korrigiertes Zugangsdatum bucht mit neuer Fälligkeit um', () => {
  const t = year2024({ end: '2024-01-31' });
  const set = statement(t, { result: 20000, ...march });
  set({ received_on: '2025-04-10' });
  x.sollstellung(t);
  const claims = x.state(t).items.filter((i) => i.kind === 'utility_back');
  assert.deepEqual(claims.map((i) => [i.due_on, i.amount_cents]), [['2025-05-10', 20000]]);
});

test('15 überschneidende Minderungen nur mit Grund und zusammen höchstens 100 Prozent', () => {
  const t = booked(x.tenancy());
  const input = { type: 'reduction', from: '2025-01-01', to: '2025-01-31', percent: 10, reason: 'Heizung' };
  book(t, input);
  assert.throws(() => book(t, input), /Grund angeben/);
  assert.throws(() => book(t, { ...input, percent: 100, override_reason: 'Wasser' }), /100 %/);
  assert.throws(() => book(t, { ...input, percent: undefined, monthly_cents: 90000, override_reason: 'Wasser' }), /100 %/);
  book(t, { ...input, override_reason: 'zweiter Mangel' });
  assert.equal(x.state(t).balance, 285000 - 19000);
});

test('16 die Minderung tilgt im Monat zuerst die Kaltmiete', () => {
  const terms = [['cold_rent', 70000], ['parking', 5000], ['service_advance', 20000]].map(([kind, amount_cents]) => ({ kind, amount_cents, valid_from: '2025-01-01' }));
  const t = booked(x.tenancy({ terms, end: '2025-01-31' }));
  book(t, { type: 'reduction', from: '2025-01-01', to: '2025-01-31', percent: 10, reason: 'x' });
  const open = Object.fromEntries(x.state(t).claims.map((c) => [c.kind, c.open]));
  assert.deepEqual([open.cold_rent, open.parking], [61000, 5000]);
});

test('18 Anfangssaldo: Alter unbekannt', () => {
  const t = x.tenancy({ start: '2020-01-01', end: null });
  settings.save(t.number, { version: 0, ledger_from: '2026-12', opening_cents: 50000, opening_note: 'Rückstand' }, x.me);
  const notices = view.account(t.number).notices;
  assert.match(notices.find((n) => n.code === 'opening_age').text, /Alter unbekannt/);
});

test('Raten gelten „älteste zuerst“: ein passender Betrag überspringt keine frühere Rate', () => {
  const rent = booked(x.tenancy({ end: '2025-01-31', cold: 15000, service: 0, heating: 0 }), '2025-03-01');
  book(rent, { type: 'damage', date: '2025-02-01', due_on: '2025-02-10', amount_cents: 15000 });
  const items = [...new Set(x.state(rent, '2025-03-01').open.map((c) => c.number))];
  book(rent, { type: 'installments', items, installment_cents: 10000, first_due_on: '2025-03-31' });
  cash(rent, '2025-03-31', 10000);
  assert.equal(x.state(rent, '2025-04-01').overdue_cents, 0, 'die pünktliche Rate deckt die erste, nicht eine spätere');

  const single = booked(x.tenancy({ end: '2025-01-31', cold: 100, service: 0, heating: 0 }), '2025-03-01');
  cash(single, '2025-01-02', 100);
  const [item] = book(single, { type: 'damage', date: '2025-02-01', due_on: '2025-02-10', amount_cents: 25000 }).items;
  book(single, { type: 'installments', item, installment_cents: 10000, first_due_on: '2025-03-15' });
  cash(single, '2025-03-15', 5000);
  assert.equal(x.state(single, '2025-03-20').overdue_cents, 5000, 'die halbe Zahlung zählt auf die erste Rate, nicht auf die Schlussrate');
});
