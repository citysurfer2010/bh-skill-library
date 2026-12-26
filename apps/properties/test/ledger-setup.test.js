'use strict';
/** An account is only kept once a start is set; the preview proposes one from the payments and writes nothing. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const run = require('../lib/ledger-run');
const view = require('../lib/ledger-view');
const settings = require('../lib/ledger-account-settings');
const bookings = require('../lib/ledger-bookings');
const payments = require('../lib/ledger-payments');
const assign = require('../lib/ledger-assign');

before(async () => { await x.startBank(); x.switchedOn('2025-02-01'); });
after(() => x.stopBank());
const count = (table) => x.db.one(`SELECT count(*) AS n FROM ${table}`).n;
const written = () => ['ledger_item', 'ledger_payment', 'ledger_share', 'ledger_account', 'ledger_booking'].map(count);

test('ohne Buchungsbeginn keine Sollstellung, keine Zuordnung, keine Buchung von Hand', async () => {
  const t = x.tenancy({ name: 'Max Beispiel', start: '2025-01-01' });
  x.pay(t, '2025-03-02', 95000);
  const out = await run.run({}, x.me);
  assert.deepEqual([out.created, out.imported, out.assigned, out.agreements, out.not_set_up], [0, 0, 0, 0, 1]);
  const account = view.account(t.number);
  assert.deepEqual([account.setup, account.state_label, account.entries.length, account.preview.length, account.notices.length], [false, 'Noch nicht eingerichtet', 0, 0, 0]);
  assert.equal(view.list().items.find((r) => r.agreement === t.number), undefined, 'beendet und nie eingerichtet');
  assert.equal(view.list({ q: t.number }).items[0].state_label, 'Noch nicht eingerichtet');
  assert.throws(() => bookings.book(t.number, { type: 'damage', amount_cents: 100, due_on: '2025-03-01' }, x.me), /noch nicht eingerichtet/);
  assert.throws(() => payments.manual({ agreement: t.number, booked_on: '2025-03-01', amount_cents: 100, method: 'cash' }, x.me), /noch nicht eingerichtet/);
});

test('Vorschau: Vorschlag ab dem ersten Monat mit Zahlungen, ohne zu schreiben; übernehmen bucht', async () => {
  const t = x.tenancy({ name: 'Erika Mustermann', start: '2025-01-01', end: '2025-04-30' });
  // paid a few days early: meant for March
  x.pay(t, '2025-02-26', 95000, { counterparty: 'Erika Mustermann', from: x.iban(901) });
  x.pay(t, '2025-04-02', 95000, { counterparty: 'Erika Mustermann', from: x.iban(901) });
  const before_ = written();
  const out = await run.run({ dry_run: true, agreement: t.number }, x.me);
  assert.deepEqual(written(), before_);
  const [row] = out.rows;
  assert.deepEqual([row.setup, row.payments_found, row.ledger_from, row.due_total_cents, row.paid_cents, row.open_cents], [false, true, '2025-03', 190000, 190000, 0]);
  settings.save(t.number, { version: 0, ledger_from: row.ledger_from }, x.me);
  await run.run({ agreement: t.number }, x.me);
  assert.deepEqual([view.account(t.number).summary.balance_cents, view.account(t.number).state_label], [0, 'Ausgeglichen']);
  const month = view.account(t.number).months[0];
  assert.deepEqual([month.month, month.payments.length, month.payments[0].cents], ['2025-03', 1, 95000]);
});

test('ohne Zahlungen wird der laufende Monat (bei beendetem Vertrag der letzte) vorgeschlagen', async () => {
  const t = x.tenancy({ name: 'Ohne Zahlung', start: '2025-01-01', end: '2025-03-31' });
  const row = (await run.run({ dry_run: true, agreement: t.number }, x.me)).rows[0];
  assert.deepEqual([row.payments_found, row.ledger_from], [false, '2025-03']);
});

test('Mietverhältnis mit Beginn nach dem Einschalten beginnt von selbst', async () => {
  const t = x.tenancy({ name: 'Neu Beispiel', start: '2025-03-01', end: '2025-04-30' });
  x.sollstellung(t);
  assert.equal(view.account(t.number).settings.ledger_from, '2025-03');
  assert.equal(view.account(t.number).summary.balance_cents, 190000);
  const same = x.tenancy({ name: 'Am selben Tag', start: '2025-02-01', end: '2025-04-30' });
  x.sollstellung(same);
  assert.equal(view.account(same.number).setup, false);
});

test('Probebuchung nennt den Saldo danach und lässt nichts zurück', async () => {
  const t = x.tenancy({ name: 'Probe Beispiel', start: '2025-03-01', end: '2025-04-30' });
  x.sollstellung(t);
  const before_ = written();
  const out = bookings.book(t.number, { type: 'reduction', reason: 'Heizung', from: '2025-03-01', to: '2025-03-31', monthly_cents: 5000, dry_run: true }, x.me);
  assert.deepEqual([out.balance_before_cents, out.balance_after_cents], [190000, 185000]);
  assert.deepEqual(written(), before_);
  assert.equal(assign.unassignedCount() >= 0, true);
});
