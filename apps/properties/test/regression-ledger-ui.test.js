'use strict';
/**
 * What the pages of the tenant accounts need so that nobody is misled: waiting money is said on the account, a plan over
 * several claims is booked as one or not at all and taken back as one, sorted out payments can be found and taken back,
 * a proposed start names its months, money without a month is listed.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const run = require('../lib/ledger-run');
const view = require('../lib/ledger-view');
const assign = require('../lib/ledger-assign');
const bookings = require('../lib/ledger-bookings');

before(async () => { await x.startBank(); });
after(() => x.stopBank());
const today = new Date().toISOString().slice(0, 10);
const count = () => x.db.one('SELECT count(*) AS n FROM ledger_booking').n;
const open = (t) => view.account(t.number).open;

test('1 wartende Zahlungen stehen am Konto, „bis zum 10. nichts“ entfällt dann', async () => {
  const t = x.tenancy({ name: 'Max Mustermann', start: '2025-01-01', end: null });
  x.pay(t, today, 45000, { counterparty: 'Amt Musterstadt', from: x.iban(811), text: 'Leistungen' });
  await run.run({}, x.me);
  const { notices } = view.account(t.number);
  assert.equal(notices[0].code, 'waiting_payments');
  assert.match(notices[0].text, /^Eine Zahlung über 450,00\s€ wartet auf Zuordnung\./);
  assert.ok(!notices.some((n) => n.code === 'nothing_by_tenth'));
});

test('3 ein Ratenplan über mehrere Posten: Vorschau, alles oder nichts, gemeinsam zurück', async () => {
  const t = x.tenancy({ name: 'Erika Beispiel', start: '2025-01-01', end: '2025-02-28' });
  await run.run({ agreement: t.number, fetch: false }, x.me);
  const items = [...new Set(open(t).map((c) => c.item))];
  const total = open(t).reduce((s, c) => s + c.open_cents, 0);
  assert.equal(total, 190000);
  const body = { type: 'installments', items, installment_cents: 50000, first_due_on: '2027-01-15' };
  const before_ = count();
  const dry = bookings.book(t.number, { ...body, dry_run: true }, x.me);
  assert.deepEqual(dry.parts.map((p) => p.amount_cents), [50000, 50000, 50000, 40000]);
  assert.equal(count(), before_);
  assert.throws(() => bookings.book(t.number, { ...body, items: [...items, 'MP-9999'] }, x.me), /nicht/);
  assert.equal(count(), before_, 'nichts gebucht');
  const made = bookings.book(t.number, body, x.me);
  assert.equal(made.numbers.length, items.length);
  assert.ok(open(t).every((c) => c.instalment));
  bookings.cancel(made.numbers.at(-1), { reason: 'neu vereinbart' }, x.me);
  assert.ok(open(t).every((c) => !c.instalment));
  assert.ok(view.account(t.number).bookings.every((b) => b.cancelled_at));
});

test('4 Aussortiertes steht unter „Aussortiert“ mit Grund und kommt durch Lösen zurück', async () => {
  const t = x.tenancy({ name: 'Lea Beispiel', start: '2025-01-01', end: '2025-02-28' });
  const id = x.pay(t, '2025-01-03', 1234, { counterparty: 'Sabine Musterfrau', from: x.iban(812), text: 'Flohmarkt' });
  await run.run({}, x.me);
  const ref = x.paymentOf(id);
  assign.assign(ref, { parts: [{ target: 'not_rent', reason: 'Privat' }] }, x.me);
  const done = assign.payments({ view: 'aside' }).items.find((p) => p.payment === ref);
  assert.ok(!assign.payments({ view: 'done' }).items.some((p) => p.payment === ref), 'Aussortiertes ist nicht „Erledigt“');
  const all = assign.payments({ view: 'aside' }).total;
  assert.equal(assign.payments({ view: 'aside', limit: 1 }).items.length, Math.min(1, all), '„Mehr laden“ erhöht die Grenze');
  assert.deepEqual([done.shares[0].target, done.shares[0].reason, done.proposals.length], ['not_rent', 'Privat', 0]);
  assign.release(ref, { reason: 'doch Miete' }, x.me);
  assert.ok(!assign.payments({ view: 'aside' }).items.some((p) => p.payment === ref));
  assert.ok(assign.payments({}).items.some((p) => p.payment === ref));
});

test('6 der Vorschlag nennt einen Buchungsbeginn nach dem Vertragsbeginn, das Konto den Vertragsbeginn', async () => {
  x.switchedOn(today);
  const t = x.tenancy({ name: 'Paul Beispiel', start: '2025-01-01', end: null });
  x.pay(t, '2025-04-02', 95000, { counterparty: 'Paul Beispiel', from: x.iban(813) });
  const out = await run.run({ dry_run: true, agreement: t.number }, x.me);
  assert.equal(out.rows[0].ledger_from, '2025-04');
  assert.equal(view.account(t.number).start_on, '2025-01-01');
  x.switchedOn('2000-01-01');
});

test('8 Guthaben ohne Monat und der ganze Zahlbetrag sind am Konto zu finden', async () => {
  const t = x.tenancy({ name: 'Jonas Beispiel', start: '2025-01-01', end: '2025-01-31' });
  x.pay(t, '2025-01-02', 116000, { counterparty: 'Jonas Beispiel', from: x.iban(814) });
  await run.run({}, x.me);
  let a = view.account(t.number);
  if (!a.unplaced.length) {
    assign.assign(assign.payments({}).items.find((p) => p.counterparty === 'Jonas Beispiel').payment, { parts: [{ target: 'rent', agreement: t.number }] }, x.me);
    a = view.account(t.number);
  }
  assert.deepEqual(a.unplaced.map((u) => [u.type, u.cents, u.total_cents]), [['credit', 21000, 116000]]);
  assert.equal(a.months[0].payments[0].total_cents, 116000);
  assert.equal(a.entries.find((e) => e.type === 'payment').total_cents, 116000);
});

test('Status: offen ohne Überfälliges ist nicht „Ausgeglichen“; mit Plan „Ratenplan“', async () => {
  const t = x.tenancy({ name: 'Nina Beispiel', start: '2025-01-01', end: '2025-01-31' });
  await run.run({ agreement: t.number, fetch: false }, x.me);
  bookings.book(t.number, { type: 'installments', items: [...new Set(x.state(t).open.map((c) => c.number))], installment_cents: 50000, first_due_on: '2099-01-15' }, x.me);
  const a = view.account(t.number);
  assert.deepEqual([a.state_label, a.summary.oldest_open_month, a.summary.days_overdue, a.summary.overdue_cents], ['Ratenplan', '2025-01', 0, 0]);
  const v = x.tenancy({ name: 'Ida Beispiel', start: '2025-01-01', end: '2025-01-31' });
  await run.run({ agreement: v.number, fetch: false }, x.me);
  require('../lib/ledger-payments').manual({ agreement: v.number, booked_on: '2025-01-05', amount_cents: view.account(v.number).summary.balance_cents, method: 'cash' }, x.me);
  assert.equal(view.account(v.number).state_label, 'Ausgeglichen');
  bookings.book(v.number, { type: 'damage', amount_cents: 100, due_on: '2099-01-01' }, x.me);
  assert.deepEqual([view.account(v.number).state_label, view.account(v.number).summary.days_overdue], ['Offen', 0]);
});
