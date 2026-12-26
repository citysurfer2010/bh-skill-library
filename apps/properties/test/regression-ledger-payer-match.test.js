'use strict';
/** Findings of the trial run: whom a payment is offered to, and finding the start by what comes into the account. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const run = require('../lib/ledger-run');
const view = require('../lib/ledger-view');
const assign = require('../lib/ledger-assign');
const settings = require('../lib/ledger-account-settings');

before(async () => { await x.startBank(); x.switchedOn('2025-02-01'); });
after(() => x.stopBank());
const offer = (id) => assign.payments({ limit: 500 }).items.find((p) => p.payment === x.paymentOf(id)).proposals;
const waiting = (t) => view.account(t.number).notices.find((n) => n.code === 'waiting_payments')?.count || 0;
const next = (shared, start = '2025-04-01') => {
  const t = x.tenancy({ name: 'Nina Nachmieter', shared, start, end: null });
  settings.save(t.number, { version: 0, ledger_from: start.slice(0, 7) }, x.me);
  return t;
};

test('1 Zahlung des bisherigen Mieters wird nicht dem Nachmieter angeboten, auch wenn dessen Vorgänger nicht eingerichtet ist', async () => {
  const shared = x.account();
  const old = x.tenancy({ name: 'Viktor Vorgaenger', shared });
  const new_ = next(shared);
  const named = x.pay(old, '2025-03-03', 95000, { counterparty: 'Viktor Vorgaenger', from: x.iban(830), text: 'Miete Viktor Vorgaenger' });
  const text = x.pay(old, '2025-03-25', 95000, { counterparty: 'Amt Musterstadt', from: x.iban(831), text: 'Miete Viktor Vorgaenger' });
  await run.run({}, x.me);
  for (const id of [named, text]) {
    const list = offer(id);
    assert.deepEqual(list.map((p) => p.agreement), [old.number]);
    assert.deepEqual([list[0].setup, list[0].reasons[0]], [false, 'Konto noch nicht eingerichtet']);
  }
  assert.equal(waiting(new_), 0);
});

test('2 „zahlt auf dieses Mietkonto“ nur bei genau einem laufenden Mietverhältnis; vor Beginn nur mit Name oder Text', async () => {
  const shared = x.account();
  const a = x.tenancy({ name: 'Anna Alt', shared, end: null, cold: 30000, service: 0, heating: 0 });
  const b = x.tenancy({ name: 'Bernd Bald', shared, start: '2025-05-01', end: null, cold: 40000, service: 0, heating: 0 });
  for (const t of [a, b]) settings.save(t.number, { version: 0, ledger_from: t === a ? '2025-01' : '2025-05' }, x.me);
  const early = x.pay(a, '2025-04-20', 40000, { counterparty: 'Fremde Person', from: x.iban(832), text: 'Geld' });
  const earlyNamed = x.pay(a, '2025-04-21', 12300, { counterparty: 'Bernd Bald', from: x.iban(833), text: 'vorab' });
  const two = x.pay(a, '2025-06-03', 111, { counterparty: 'Fremde Person', from: x.iban(832), text: 'Geld' });
  await run.run({}, x.me);
  assert.deepEqual(offer(early).map((p) => p.agreement), [a.number]);
  assert.deepEqual(offer(earlyNamed).map((p) => p.agreement), [b.number]);
  assert.deepEqual(offer(two), []);
  assert.equal(waiting(b), 1);
  assert.equal(waiting(a), 1);
});

test('3 Buchungsbeginn: Monatssumme auf dem eigenen Mietkonto ist die Miete, egal wer zahlt', async () => {
  const parent = x.tenancy({ name: 'Kim Kind', end: '2025-04-30' });
  x.pay(parent, '2025-02-27', 95000, { counterparty: 'Petra Elternteil', from: x.iban(840), text: 'Wohnung' });
  x.pay(parent, '2025-04-02', 95000, { counterparty: 'Petra Elternteil', from: x.iban(840), text: 'Wohnung' });
  const halves = x.tenancy({ name: 'Hanna Haelfte', end: '2025-04-30' });
  for (const [k, who] of [[841, 'Erste Person'], [842, 'Zweite Person']]) x.pay(halves, '2025-02-03', 47500, { counterparty: who, from: x.iban(k), text: 'Anteil' });
  const none = x.tenancy({ name: 'Otto Offen', end: '2025-04-30' });
  x.pay(none, '2025-02-03', 12345, { counterparty: 'Jemand', from: x.iban(843), text: 'x' });
  const rows = [];
  for (const t of [parent, halves, none]) rows.push((await run.run({ dry_run: true, agreement: t.number }, x.me)).rows[0]);
  assert.deepEqual(rows.map((r) => [r.payments_found, r.ledger_from, r.paid_cents]), [[true, '2025-03', 0], [true, '2025-02', 0], [false, '2025-04', 0]]);
  assert.equal(x.db.one('SELECT count(*) AS n FROM ledger_share s JOIN ledger_payment p ON p.id = s.payment WHERE p.iban IN (?, ?)', x.iban(840), x.iban(841)).n, 0);
});
