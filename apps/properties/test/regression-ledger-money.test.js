'use strict';
/** Review of the tenant accounts, money: order of settlement, automatic assignment, cut before the ledger, bank changes. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const assign = require('../lib/ledger-assign');
const payments = require('../lib/ledger-payments');
const settings = require('../lib/ledger-account-settings');
const bookings = require('../lib/ledger-bookings');
const view = require('../lib/ledger-view');
const run = require('../lib/ledger-run');
const { wishOf } = require('../lib/ledger-text');

before(x.startBank);
after(x.stopBank);
const free = (id) => assign.payments({ view: 'all', limit: 500 }).items.find((p) => p.payment === x.paymentOf(id));
const booked = (t, now) => { x.sollstellung(t, now); return t; };
const payer = (t, k) => assign.savePayer(t.number, { iban: x.iban(k), name: 'Zahler' }, x.me);
const cash = (t, booked_on, amount_cents, more = {}) => payments.manual({ agreement: t.number, booked_on, amount_cents, method: 'cash', ...more }, x.me);

test('1 eine neue Sollstellung ändert die Verrechnung früherer Zahlungen nicht', () => {
  const t = booked(x.tenancy(), '2025-01-20');
  cash(t, '2025-01-03', 40000);
  cash(t, '2025-01-06', 95000);
  assert.deepEqual([x.openBy(x.state(t, '2025-01-20')), x.state(t, '2025-01-20').unapplied], [{ '2025-01': 0 }, 40000]);
  x.sollstellung(t, '2025-02-01');
  assert.deepEqual(x.openBy(x.state(t, '2025-02-01')), { '2025-01': 0, '2025-02': 55000 });
  assert.equal(x.state(t, '2025-02-01').overdue_cents, 0);
  const u = booked(x.tenancy({ end: '2025-04-30' }), '2025-03-20');
  for (const [day, cents] of [['2025-01-03', 95000], ['2025-02-03', 93000], ['2025-03-03', 95000]]) cash(u, day, cents);
  assert.deepEqual(x.openBy(x.state(u, '2025-03-20')), { '2025-01': 0, '2025-02': 2000, '2025-03': 0 });
  x.sollstellung(u, '2025-04-01');
  assert.deepEqual(x.openBy(x.state(u, '2025-04-01')), { '2025-01': 0, '2025-02': 2000, '2025-03': 0, '2025-04': 95000 });
});

test('2 bestätigte IBAN bucht nicht, wenn ein anderes Mietverhältnis passt', async () => {
  const shared = x.account();
  const a = booked(x.tenancy({ name: 'Erika Mustermann', shared, cold: 30000, service: 0, heating: 0 }));
  const b = booked(x.tenancy({ name: 'Moritz Beispiel', shared, cold: 40000, service: 0, heating: 0 }));
  payer(a, 1010);
  const p = x.pay(b, '2025-02-03', 40000, { counterparty: 'Jobcenter Musterstadt', from: x.iban(1010), text: 'Miete Moritz Beispiel' });
  const two = x.account();
  const old = booked(x.tenancy({ name: 'Karl Kette', shared: two }));
  const next = booked(x.tenancy({ name: 'Karl Kette', shared: two, start: '2025-04-01', end: '2025-06-30', cold: 80000 }));
  payer(old, 1011);
  cash(old, '2025-01-03', 285000);
  const q = x.pay(next, '2025-04-03', 100000, { counterparty: 'Karl Kette', from: x.iban(1011) });
  await x.fetch();
  assert.deepEqual([free(p).open_cents, free(q).open_cents], [40000, 100000]);
  const first = free(p).proposals[0];
  assert.equal(first.agreement, b.number);
  assert.ok(first.reasons.includes('Nennt einen anderen Mieter dieses Kontos') || first.reasons.includes('Name im Verwendungszweck'));
  assert.equal(free(q).proposals[0].agreement, next.number);
});

test('3 Kaution in der Überweisung wird nicht als Miete gebucht, sondern aufgeteilt vorgeschlagen', async () => {
  const t = booked(x.tenancy({ name: 'Kai Kaution' }));
  x.make('deposit', { agreement: t.number, kind: 'cash', target_cents: 210000, installments: 3, note: 'x' });
  payer(t, 1020);
  const from = x.iban(1020); const counterparty = 'Kai Kaution';
  const all_ = x.pay(t, '2025-01-03', 305000, { counterparty, from, text: 'Erste Zahlung' });
  const one_ = x.pay(t, '2025-02-03', 165000, { counterparty, from, text: 'Miete und Rate' });
  const two = x.pay(t, '2025-02-05', 140000, { counterparty, from, text: 'zwei Raten' });
  await x.fetch();
  assert.deepEqual([all_, one_, two].map((id) => free(id).open_cents), [305000, 165000, 140000]);
  assert.deepEqual(free(all_).proposals.slice(0, 2).map((p) => [p.target, p.amount_cents]), [['rent', 95000], ['deposit', 210000]]);
  assert.deepEqual(free(one_).proposals.slice(0, 2).map((p) => [p.target, p.amount_cents]), [['rent', 95000], ['deposit', 70000]]);
  assert.deepEqual([free(two).proposals[0].target, free(two).proposals[0].amount_cents], ['deposit', 140000]);
  const month = x.pay(t, '2025-03-03', 95000, { counterparty, from });
  await x.fetch();
  assert.equal(free(month).open_cents, 0);
});

test('5 die erste Miete drei Wochen vor Vertragsbeginn wird geholt und gebucht', async () => {
  const t = booked(x.tenancy({ name: 'Frida Frueh', start: '2025-03-01', end: '2025-04-30' }));
  const p = x.pay(t, '2025-02-12', 95000, { counterparty: 'Frida Frueh', from: x.iban(1002) });
  await x.fetch();
  assert.equal(x.asked.get(t.account.iban), '2024-12-01');
  assert.deepEqual([free(p).open_cents, x.state(t).paid], [0, 95000]);
});

test('6 ein Schnitt für Posten und Zahlungen: was vor dem Buchungsbeginn liegt, steckt im Anfangssaldo', async () => {
  const t = booked(x.tenancy({ name: 'Sina Schnitt', end: '2025-12-31' }));
  bookings.book(t.number, { type: 'damage', date: '2025-03-01', due_on: '2025-03-15', amount_cents: 12000 }, x.me);
  cash(t, '2025-03-14', 12000, { kind: 'damage' });
  settings.save(t.number, { version: 0, ledger_from: '2025-12', opening_cents: 0 }, x.me);
  assert.equal(x.state(t).balance, 95000);
  assert.throws(() => bookings.book(t.number, { type: 'damage', date: '2025-02-01', due_on: '2025-02-15', amount_cents: 500 }, x.me), /Anfangssaldo/);
  const u = booked(x.tenancy({ name: 'Theo Text' }));
  settings.save(u.number, { version: 0, ledger_from: '2025-03' }, x.me);
  const p = x.pay(u, '2025-02-24', 95000, { counterparty: 'Theo Text', from: x.iban(1060), text: 'Miete Februar 2025' });
  await x.fetch();
  assert.deepEqual([free(p).open_cents, x.state(u).balance], [95000, 95000]);
  assert.match(free(p).proposals[0].reasons[0], /vor dem Buchungsbeginn/);
});

test('8 eine unter neuer Nummer gelieferte Bankbuchung zählt nicht doppelt und wird gemeldet', async () => {
  const t = booked(x.tenancy({ name: 'Ida Doppel' }));
  payer(t, 1104);
  const id = x.pay(t, '2025-01-03', 95000, { from: x.iban(1104) });
  await x.fetch();
  x.bank.set(t.account.iban, [{ id: id + 90000, booked_on: '2025-01-04', amount_cents: 95000, counterparty: 'Ida Doppel', iban: '', text: 'Miete' }]);
  await x.fetch();
  assert.equal(x.state(t).paid, 95000);
  assert.equal(free(id + 90000).open_cents, 95000);
  assert.equal(free(id + 90000).replaces, x.paymentOf(id));
  assert.equal(free(id).bank_state, 'missing');
  assert.ok(view.account(t.number).notices.some((n) => n.code === 'bank_missing'));
  assign.release(x.paymentOf(id), { reason: 'neu geliefert' }, x.me);
  await x.fetch();
  assert.equal(x.state(t).paid, 0);
  assert.ok(!view.account(t.number).notices.some((n) => n.code === 'bank_missing'));
});

test('9 Verwendungszweck: Miete mit Nebenkosten bleibt Miete, Wohnungsnummern und Namen sind keine Monate', () => {
  const read = (s) => wishOf(s, '2026-01-03');
  for (const s of ['Miete und Nebenkosten 2024', 'Miete inkl. Strom', 'Miete WE 3/25', 'Miete Whg. 3/12', 'Familie Mai Miete', 'Miete Jan Beispiel']) assert.equal(read(s), null, s);
  assert.deepEqual(read('Miete Jan'), { month: '2026-01' });
  assert.deepEqual(read('Miete Jan. 25'), { month: '2025-01' });
  assert.deepEqual(read('Miete Sept 2025'), { month: '2025-09' });
  assert.deepEqual(read('Miete Nebenkostenabrechnung 2024'), { kind: 'utility_back', year: 2024 });
});

test('11 Rücklastschrift ohne IBAN steht unter Zuzuordnen und lässt sich mit Grund gegenbuchen', async () => {
  const t = booked(x.tenancy({ name: 'Rolf Rueck' }));
  payer(t, 1106);
  const paid = x.pay(t, '2025-01-03', 95000, { from: x.iban(1106), counterparty: 'Rolf Rueck' });
  await x.fetch();
  const back = x.pay(t, '2025-01-08', -95000, { from: '', counterparty: 'Musterbank', text: 'RUECKLASTSCHRIFT Rolf Rueck' });
  await x.fetch();
  const offer = free(back).proposals[0];
  assert.deepEqual([offer.target, offer.payment, offer.agreement], ['return', x.paymentOf(paid), t.number]);
  assign.assign(x.paymentOf(back), { parts: [{ target: offer.target, payment: offer.payment, amount_cents: offer.amount_cents, reason: offer.reason }] }, x.me);
  assert.deepEqual([x.state(t).paid, free(back).open_cents, free(paid).open_cents], [0, 0, 0]);
});

test('14 gleiche Zahlung von Hand: erst nachfragen', async () => {
  const t = booked(x.tenancy({ name: 'Doro Doppel' }));
  payer(t, 1108);
  x.pay(t, '2025-01-03', 95000, { from: x.iban(1108) });
  await x.fetch();
  const again = { agreement: t.number, booked_on: '2025-01-05', amount_cents: 95000, method: 'transfer' };
  assert.throws(() => payments.manual(again, x.me), (e) => /zweite Zahlung/.test(e.message));
  assert.equal(x.state(t).paid, 95000);
  payments.manual({ ...again, confirm_duplicate: true }, x.me);
  assert.equal(x.state(t).paid, 190000);
});

test('19 „zurück“ nur mit Gegenbuchung und Grund', () => {
  const t = booked(x.tenancy({ name: 'Gerd Grund' }));
  const p = cash(t, '2025-01-03', 1000);
  assign.release(p.payment, { reason: 'x' }, x.me);
  assert.throws(() => assign.assign(p.payment, { parts: [{ target: 'return' }] }, x.me), /Grund/);
  assert.throws(() => assign.assign(p.payment, { parts: [{ target: 'return', reason: 'x' }] }, x.me), /Gegenbuchung/);
});

test('20 stündlich geholte Buchungen gehören dem System', async () => {
  const t = booked(x.tenancy({ name: 'Uli Uhr' }));
  await x.fetch();
  const id = x.pay(t, '2025-01-03', 95000, { counterparty: 'Uli Uhr', from: x.iban(1200) });
  await run.tick(Date.now() + 5 * 3600_000);
  assert.equal(x.db.one('SELECT created_by FROM ledger_payment WHERE finance_id = ?', String(id)).created_by, 'system');
});
