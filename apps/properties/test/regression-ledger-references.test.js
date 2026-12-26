'use strict';
/** Second review: a credit that takes back a claim lives exactly as long as that claim or result stands in the account. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const payments = require('../lib/ledger-payments');
const settings = require('../lib/ledger-account-settings');
const bookings = require('../lib/ledger-bookings');
const view = require('../lib/ledger-view');
const run = require('../lib/ledger-run');
const { allocate } = require('../lib/ledger-allocate');

before(x.startBank);
after(x.stopBank);
const cash = (t, booked_on, amount_cents, more = {}) => payments.manual({ agreement: t.number, booked_on, amount_cents, method: 'cash', ...more }, x.me);
const book = (t, input) => bookings.book(t.number, input, x.me);
const codes = (t) => view.account(t.number).notices.map((n) => n.code);
const offsets = (t) => x.state(t).items.filter((i) => ['advance_offset', 'opening_offset'].includes(i.kind)).reduce((s, i) => s + i.amount_cents, 0);

/** A released statement of 2024, 2.750,00 € advances really paid → sets further fields and runs the account. */
function statement(t, { result = 35000, paid = 275000, ...more }) {
  const id = Number(x.db.run(`INSERT INTO utility_statement (agreement, period_from, period_to, status, revision, result_cents, repairs_only, paid_override_cents, created_by, created_at, updated_by, updated_at)
    VALUES (?, '2024-01-01', '2024-12-31', 'draft', 1, ?, 0, ?, 'x', 'x', 'x', 'x')`, t.row().id, result, paid).lastInsertRowid);
  const set = (v) => { x.db.run(`UPDATE utility_statement SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(v), id); x.sollstellung(t); };
  set({ number: `NK-${String(id).padStart(4, '0')}`, status: 'released', ...more });
  return set;
}
/** 2024 kept in the account, December not paid: 950,00 € open. */
function year2024() {
  const t = x.tenancy({ start: '2024-01-01', end: '2024-12-31' });
  x.sollstellung(t);
  cash(t, '2024-11-05', 95000 * 11);
  return t;
}
const march = { sent_on: '2025-03-01', received_on: '2025-03-03' };
const late = { sent_on: '2026-02-01', received_on: '2026-02-10' };

test('1 Vorauszahlung im Anfangssaldo: Vorschlag, erst die Bestätigung bucht', () => {
  const t = x.tenancy({ start: '2024-01-01', end: '2025-01-31' });
  settings.save(t.number, { version: 0, ledger_from: '2025-01', opening_cents: 95000, opening_note: 'Dezember 2024' }, x.me);
  cash(t, '2025-01-03', 95000, { month: '2025-01' });
  statement(t, march);
  assert.equal(x.state(t).balance, 130000);
  const notice = view.account(t.number).notices.find((n) => n.code === 'statement_opening_offset');
  assert.deepEqual(notice.proposal, { type: 'opening_offset', year: 2024, amount_cents: 25000 });
  assert.throws(() => book(t, { ...notice.proposal, amount_cents: 30000 }), /Höchstens/);
  book(t, notice.proposal);
  assert.equal(x.state(t).balance, 105000);
  assert.ok(!codes(t).includes('statement_opening_offset'));
  assert.equal(x.sollstellung(t).created, 0);
  // without the opening balance there is nothing left to take back
  settings.save(t.number, { version: 1, opening_cents: 0 }, x.me);
  assert.equal(offsets(t), 0);
  assert.equal(x.state(t).balance, 35000);
});

test('2 Zugang nachträglich nach der Frist: die Gegenbuchung fällt mit der Nachzahlung', () => {
  const t = year2024();
  const set = statement(t, march);
  assert.equal(x.state(t).balance, 105000);
  set({ received_on: '2026-02-10' });
  assert.deepEqual([x.state(t).balance, offsets(t)], [95000, 0]);
  assert.equal(x.sollstellung(t).created, 0);
  const u = year2024();
  statement(u, late);
  assert.equal(x.state(u).balance, 95000);
});

test('3 verspätete Abrechnung von Hand: Gegenbuchung mit der Buchung, weg mit ihrem Storno', () => {
  const t = year2024();
  statement(t, late);
  const made = book(t, { type: 'utility_back', year: 2024, amount_cents: 35000, due_on: '2026-03-10', reason: 'vereinbart' });
  assert.deepEqual([x.state(t).balance, offsets(t)], [105000, -25000]);
  bookings.cancel(made.number, { reason: 'doch nicht' }, x.me);
  assert.deepEqual([x.state(t).balance, offsets(t)], [95000, 0]);
});

test('4 Erlass auf einen weggefallenen Posten mindert keine neuen Schulden', () => {
  const t = x.tenancy({ start: '2025-01-01', end: '2025-12-31' });
  x.sollstellung(t);
  const item = x.state(t).items.find((i) => i.month === '2025-01' && i.kind === 'cold_rent').id;
  book(t, { type: 'waiver', item: `MP-${item}`, reason: 'Kulanz' });
  settings.save(t.number, { version: 0, ledger_from: '2025-12', opening_cents: 0 }, x.me);
  assert.equal(x.state(t).balance, 95000);
  assert.ok(codes(t).includes('credit_without_claim'));
  assert.equal(view.account(t.number, { include_reversed: 1 }).entries.at(-1).balance_cents, 95000);
  settings.save(t.number, { version: 1, ledger_from: '2025-01' }, x.me);
  assert.equal(x.state(t).balance, 95000 * 12 - 70000);
});

test('5 verschobener Buchungsbeginn und korrigiertes Zugangsdatum: der Lauf bricht nicht ab', () => {
  const t = x.tenancy({ start: '2024-01-01', end: '2025-12-31' });
  x.sollstellung(t);
  const set = statement(t, { result: 20000, paid: null, ...march });
  settings.save(t.number, { version: 0, ledger_from: '2025-04', opening_cents: 20000, opening_note: 'x' }, x.me);
  set({ received_on: '2025-04-10' });
  assert.equal(x.state(t).balance, 95000 * 9 + 20000);
});

test('5 ein gescheitertes Konto hält die anderen nicht auf und sagt es', async () => {
  const bad = x.tenancy({ name: 'Bad Beispiel' });
  const good = x.tenancy({ name: 'Gut Beispiel' });
  x.db.run(`CREATE TEMP TRIGGER boom BEFORE INSERT ON ledger_item WHEN NEW.agreement = ${Number(bad.row().id)} BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const out = await run.run({ fetch: false }, x.me);
  assert.deepEqual(out.failed.map((f) => f.agreement), [bad.number]);
  assert.equal(x.state(good).balance, 285000);
  await run.tick();
  assert.ok(codes(bad).includes('run_failed'));
  x.db.run('DROP TRIGGER boom');
  await run.run({ fetch: false }, x.me);
  assert.ok(!codes(bad).includes('run_failed'));
});

test('später Buchungsbeginn: eine gebuchte Abrechnung fällt nicht still heraus', () => {
  const t = x.tenancy({ start: '2024-01-01', end: '2025-12-31' });
  x.sollstellung(t);
  statement(t, { result: 20000, paid: null, ...march });
  settings.save(t.number, { version: 0, ledger_from: '2025-04', opening_cents: 0 }, x.me);
  const found = () => view.account(t.number).notices.find((n) => n.code === 'statement_in_opening');
  assert.equal(found().text, '200,00 € aus der Abrechnung 2024 gelten als im Anfangssaldo enthalten. Bitte prüfen.');
  const input = { type: 'utility_back', year: 2024, amount_cents: 20000, due_on: '2026-03-10' };
  assert.throws(() => book(t, input), /Grund/);
  const made = book(t, { ...input, reason: 'nicht im Anfangssaldo' });
  assert.equal(x.state(t).balance, 95000 * 9 + 20000);
  assert.equal(found(), undefined);
  bookings.cancel(made.number, { reason: 'x' }, x.me);
  assert.throws(() => settings.confirm(t.number, { ...found().confirm, amount_cents: 1 }, x.me), /neu laden/);
  settings.confirm(t.number, found().confirm, x.me);
  assert.equal(found(), undefined);
  assert.throws(() => book(t, { ...input, reason: 'x' }), /von selbst/);
});

test('später Buchungsbeginn: auch bei der Handbuchung wird die offene Vorauszahlung zurückgenommen', () => {
  const t = year2024();
  x.db.run('UPDATE agreement SET end_on = ? WHERE id = ?', '2025-12-31', t.row().id);
  statement(t, march);
  settings.save(t.number, { version: 0, ledger_from: '2025-04', opening_cents: 95000, opening_note: 'Dezember 2024' }, x.me);
  assert.ok(codes(t).includes('statement_in_opening'));
  assert.ok(!codes(t).includes('statement_opening_offset'));
  const made = book(t, { type: 'utility_back', year: 2024, amount_cents: 35000, due_on: '2026-03-10', reason: 'nicht im Anfangssaldo' });
  const offer = view.account(t.number).notices.find((n) => n.code === 'statement_opening_offset');
  assert.deepEqual(offer.proposal, { type: 'opening_offset', year: 2024, amount_cents: 25000 });
  book(t, offer.proposal);
  assert.equal(x.state(t).balance, 95000 * 9 + 95000 + 35000 - 25000);
  bookings.cancel(made.number, { reason: 'x' }, x.me);
  assert.equal(offsets(t), 0);
});

test('vorausschauend nur der nächste Monat', () => {
  const claim = (ref, month, cents) => ({ ref, month, date: `${month}-01`, due: `${month}-03`, kind: 'cold_rent', cents });
  const list = [claim('a', '2025-02', 1000), claim('b', '2025-03', 950)];
  const paid = [{ type: 'payment', ref: 'z', date: '2025-01-28', cents: 950, wish: null }];
  assert.deepEqual(allocate(list.slice(0, 1), paid).claims.map((c) => c.open), [50]);
  assert.deepEqual(allocate(list, paid).claims.map((c) => c.open), [50, 950]);
});
