'use strict';
/** „Buchung erfassen“: every type, its direction and locks, cancelling, instalments, flags, utility statements, the deposit. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const { book, cancel, CLAIMS, CREDITS } = require('../lib/ledger-bookings');
const settings = require('../lib/ledger-account-settings');
const payments = require('../lib/ledger-payments');
const view = require('../lib/ledger-view');

before(x.startBank);
after(x.stopBank);
const tenancy = (more) => { const t = x.tenancy(more); x.sollstellung(t); return t; };
const on = (t, type, more = {}) => book(t.number, { type, date: '2025-03-10', due_on: '2025-03-24', amount_cents: 1000, ...more }, x.me);
const BASE = 285000;

test('Forderungen und Gutschriften: Richtung, Pflichtangaben, Storno per Gegenbuchung', () => {
  const t = tenancy();
  const claims = ['damage', 'electricity', 'cleaning', 'keys', 'dunning_fee', 'return_debit_fee'];
  for (const type of claims) on(t, type);
  on(t, 'other_claim', { text: 'Sperrmüll' });
  assert.throws(() => on(t, 'other_claim'), /Text/);
  assert.throws(() => on(t, 'damage', { due_on: '' }), /Fällig/);
  assert.throws(() => on(t, 'damage', { amount_cents: -1 }), /größer als 0/);
  assert.throws(() => on(t, 'damage', { date: '2999-01-01' }), /Zukunft/);
  assert.throws(() => on(t, 'damage', { document_ref: 'x' }), /Beleg/);
  assert.equal(x.state(t).balance, BASE + 7000);
  for (const type of ['tenant_repair', 'refund', 'goodwill']) on(t, type);
  on(t, 'other_credit', { text: 'Gutschrift' });
  assert.equal(x.state(t).balance, BASE + 3000);
  const made = on(t, 'damage', { amount_cents: 500, external_key: 's1' });
  assert.equal(on(t, 'damage', { external_key: 's1' }).duplicate, true);
  assert.throws(() => cancel(made.number, {}, x.me), /Grund/);
  assert.ok(cancel(made.number, { reason: 'Irrtum' }, x.me).cancelled_at);
  assert.throws(() => cancel(made.number, { reason: 'noch mal' }, x.me), /schon storniert/);
  assert.equal(x.state(t).balance, BASE + 3000);
  assert.ok(CLAIMS.includes('small_repair') && CREDITS.includes('waiver'));
});

test('Erlass mit Grund auf einen Posten; höchstens was offen ist', () => {
  const t = tenancy();
  const item = on(t, 'dunning_fee', { amount_cents: 500 }).items[0];
  assert.throws(() => on(t, 'waiver', { item, amount_cents: 500 }), /Grund/);
  assert.throws(() => on(t, 'waiver', { item, amount_cents: 900, reason: 'Kulanz' }), /höchstens/);
  on(t, 'waiver', { item, amount_cents: undefined, reason: 'Kulanz' });
  assert.equal(x.state(t).open.some((c) => c.number === item), false);
});

test('Mietminderung: Prozent der Bruttomiete, tagesanteilig, je Monat eine Zeile, auch rückwirkend; keine doppelte', () => {
  const t = tenancy();
  assert.throws(() => on(t, 'reduction', { from: '2025-01-01', percent: 10 }), /Grund/);
  assert.throws(() => on(t, 'reduction', { from: '2025-01-01', reason: 'Heizung', percent: 10, monthly_cents: 100 }), /Entweder/);
  const made = on(t, 'reduction', { from: '2025-02-15', to: '2025-03-31', percent: 10, reason: 'Heizung ausgefallen', disputed: true, case_ref: 'V000001' });
  const lines = x.state(t).items.filter((i) => i.kind === 'reduction').map((i) => [i.month, i.amount_cents]);
  assert.deepEqual(lines, [['2025-02', -4750], ['2025-03', -9500]]);
  assert.equal(x.state(t).items.filter((i) => i.kind === 'cold_rent').every((i) => i.amount_cents === 70000), true);
  assert.equal(x.sollstellung(t).created, 0);
  assert.ok(view.account(t.number).notices.some((n) => n.code === 'disputed_reduction'));
  cancel(made.number, { reason: 'behoben' }, x.me);
  assert.equal(x.state(t).balance, BASE);
  on(t, 'reduction', { from: '2025-01-01', to: '2025-01-31', monthly_cents: 5000, reason: 'Schimmel' });
  assert.equal(x.state(t).balance, BASE - 5000);
  x.make('term', { agreement: t.number, kind: 'reduction', amount_cents: 100, valid_from: '2025-02-01' });
  assert.throws(() => on(t, 'reduction', { from: '2025-02-01', monthly_cents: 100, reason: 'x' }), /schon eine Mietposition/);
});

test('Nebenkosten von Hand: je Jahr nur einmal', () => {
  const t = tenancy();
  assert.throws(() => on(t, 'utility_back', {}), /Jahr/);
  on(t, 'utility_back', { year: 2024, amount_cents: 12000 });
  assert.throws(() => on(t, 'utility_credit', { year: 2024 }), /schon gebucht/);
  on(t, 'utility_credit', { year: 2023 });
  assert.equal(x.state(t).balance, BASE + 11000);
});

test('Kleinreparatur: Klausel und Grenzen warnen, nur mit Grund darüber', () => {
  const t = tenancy({ end: '2025-12-31', minor_repair_clause: 'yes', minor_repair_cents: 10000, minor_repair_year_cents: 15000 });
  assert.throws(() => on(t, 'small_repair', { amount_cents: 8000 }), /Beleg/);
  on(t, 'small_repair', { amount_cents: 8000, case_ref: 'V000002' });
  assert.throws(() => on(t, 'small_repair', { amount_cents: 12000, document_ref: 'D000001' }), (e) => e.code === 'repair_warning' && /Einzelgrenze/.test(e.message) && /Jahresgrenze/.test(e.message));
  const over = on(t, 'small_repair', { amount_cents: 12000, document_ref: 'D000001', override_reason: 'Vereinbart' });
  assert.equal(over.details.warnings.length, 2);
  const none = tenancy();
  assert.throws(() => on(none, 'small_repair', { case_ref: 'V000003' }), /nicht geprüft/);
});

test('Ratenzahlung: Summe bleibt, Überfälligkeit nach den Raten; Kennzeichen mit Grund', () => {
  const t = tenancy({ end: '2025-01-31' });
  const item = on(t, 'damage', { amount_cents: 12000, due_on: '2025-03-20' }).items[0];
  assert.throws(() => on(t, 'installments', { item, parts: [{ due_on: '2025-04-01', amount_cents: 100 }] }), /Raten ergeben/);
  const plan = on(t, 'installments', { item, installment_cents: 5000, first_due_on: '2025-04-30' });
  assert.deepEqual(plan.details.parts.map((p) => [p.due_on, p.amount_cents]), [['2025-04-30', 5000], ['2025-05-30', 5000], ['2025-06-30', 2000]]);
  assert.throws(() => on(t, 'installments', { item, installment_cents: 5000, first_due_on: '2025-05-01' }), /schon einen Ratenplan/);
  const owed = (now) => x.state(t, now).overdue_cents - 95000;
  assert.deepEqual([owed('2025-04-15'), owed('2025-05-15'), owed('2025-07-01')], [0, 5000, 12000]);
  cancel(plan.number, { reason: 'neu' }, x.me);
  assert.equal(owed('2025-04-15'), 12000);
  assert.throws(() => settings.flag(t.number, { item, flag: 'no_overdue' }, x.me), /Grund/);
  settings.flag(t.number, { item, flag: 'no_overdue', until: '2025-06-30', reason: 'Stundung' }, x.me);
  assert.deepEqual([owed('2025-04-15'), owed('2025-07-01')], [0, 12000]);
  settings.flag(t.number, { item, flag: 'no_auto', reason: 'strittig' }, x.me);
  payments.manual({ agreement: t.number, booked_on: '2025-04-01', amount_cents: 100000, method: 'cash' }, x.me);
  assert.deepEqual([x.state(t).unapplied, x.state(t).balance], [5000, 7000]);
  settings.flag(t.number, { item, flag: 'no_auto', active: false, reason: 'geklärt' }, x.me);
  assert.equal(x.state(t).unapplied, 0);
});

test('Verrechnung mit der Kaution: nur einmal, Storno im Kautionskonto nimmt sie zurück', () => {
  const t = tenancy();
  const deposit = x.make('deposit', { agreement: t.number, kind: 'cash', target_cents: 200000, note: 'bar' });
  x.make('deposit_movement', { deposit, kind: 'payment', amount_cents: 200000, booked_on: '2025-01-01', to_account: t.account.number });
  const claim = x.make('deposit_claim', { deposit, reason: 'arrears', amount_cents: 50000, basis: 'Miete', status: 'determined' });
  const movement = x.make('deposit_movement', { deposit, kind: 'offset', amount_cents: 50000, booked_on: '2025-03-01', from_account: t.account.number, claim });
  assert.throws(() => on(t, 'deposit_offset', { movement: 'KB-9999' }), /Kautionskonto/);
  on(t, 'deposit_offset', { movement, amount_cents: undefined });
  assert.throws(() => on(t, 'deposit_offset', { movement }), /schon gebucht/);
  assert.equal(x.state(t).balance, BASE - 50000);
  require('../lib/deposits').reverse(movement, { note: 'Irrtum' }, x.me);
  x.sollstellung(t);
  assert.equal(x.state(t).balance, BASE);
});

/** A released statement as the release leaves it, without computing one. */
function statement(t, { year = 2024, result, revision = 1, cancelled = null }) {
  const id = Number(x.db.run(`INSERT INTO utility_statement (agreement, period_from, period_to, status, revision, result_cents, repairs_only, cancel_reason, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, 'draft', ?, ?, 0, ?, 'x', 'x', 'x', 'x')`, t.row().id, `${year}-01-01`, `${year}-12-31`, revision, result, cancelled).lastInsertRowid);
  x.db.run("UPDATE utility_statement SET number = ?, status = 'released' WHERE id = ?", `NK-${String(id).padStart(4, '0')}`, id);
  return (values) => x.db.run(`UPDATE utility_statement SET ${Object.keys(values).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(values), id);
}

test('Abrechnung: Nachzahlung erst mit Zugang, 30 Tage; Korrektur bucht die Differenz, Storno den Rest', () => {
  const t = tenancy({ start: '2024-01-01', end: '2024-01-31' });
  const base = x.state(t).balance;
  const note = statement(t, { result: 20000 });
  x.sollstellung(t);
  assert.equal(x.state(t).balance, base);
  assert.ok(view.account(t.number).notices.some((n) => n.code === 'statement_no_receipt'));
  note({ sent_on: '2025-03-01', received_on: '2025-03-04' });
  x.sollstellung(t); x.sollstellung(t);
  const [claim] = x.state(t).items.filter((i) => i.source === 'statement');
  assert.deepEqual([claim.amount_cents, claim.due_on, claim.kind], [20000, '2025-04-03', 'utility_back']);
  assert.throws(() => on(t, 'utility_back', { year: 2024 }), /freigegebene Abrechnung/);
  statement(t, { result: 15000, revision: 2 })({ sent_on: '2025-04-01', received_on: '2025-04-03' });
  x.sollstellung(t);
  assert.equal(x.state(t).balance, base + 15000);
  statement(t, { result: 0, revision: 3, cancelled: 'falsch' });
  x.sollstellung(t);
  assert.equal(x.state(t).balance, base);
  const credit = statement(t, { year: 2023, result: -3000 });
  credit({ sent_on: '2025-05-02' });
  x.sollstellung(t);
  assert.equal(x.state(t).balance, base - 3000);
  const late = statement(t, { year: 2022, result: 4000 });
  late({ received_on: '2025-05-02', sent_on: '2025-05-02' });
  assert.ok(view.account(t.number).notices.some((n) => n.code === 'statement_late'));
});
