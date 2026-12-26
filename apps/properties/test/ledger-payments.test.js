'use strict';
/** Money: assignment, order of settlement, part and over payments, two tenancies on one account, returns, undo. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const assign = require('../lib/ledger-assign');
const payments = require('../lib/ledger-payments');
const view = require('../lib/ledger-view');
const { allocate } = require('../lib/ledger-allocate');
const { wishOf } = require('../lib/ledger-text');

before(x.startBank);
after(x.stopBank);
const free = (id) => assign.payments({ view: 'all' }).items.find((p) => p.payment === x.paymentOf(id));
const booked = (t) => { x.sollstellung(t); return t; };

test('Text des Zahlers: Monat, Zweck, kein Datum', () => {
  assert.deepEqual(wishOf('Miete März 2025', '2025-04-01'), { month: '2025-03' });
  assert.deepEqual(wishOf('Miete 12/25', '2026-01-02'), { month: '2025-12' });
  assert.deepEqual(wishOf('Dezember', '2026-01-02'), { month: '2025-12' });
  assert.deepEqual(wishOf('Nebenkostenabrechnung 2024', '2025-04-01'), { kind: 'utility_back', year: 2024 });
  assert.deepEqual(wishOf('Strom Nachzahlung', '2025-04-01'), { kind: 'electricity' });
  assert.equal(wishOf('Miete vom 03.05.2025', '2025-04-01'), null);
  assert.equal(wishOf('Miete inkl. Nebenkosten', '2025-04-01'), null);
});

test('Verrechnung: im Monat erst Vorauszahlungen, dann Kaltmiete; Teil-, Über- und Sammelzahlung', async () => {
  const t = booked(x.tenancy());
  x.db.run("INSERT INTO ledger_payer (agreement, iban, created_by, created_at) VALUES (?, ?, 'erika@beispiel.de', '2025-01-01')", t.row().id, x.iban(900));
  x.pay(t, '2025-01-03', 40000);
  await x.fetch();
  let open = x.state(t, '2025-01-20').claims.filter((c) => c.month === '2025-01').map((c) => [c.kind, c.open]);
  assert.deepEqual(open, [['cold_rent', 55000], ['service_advance', 0], ['heating_advance', 0]]);
  assert.deepEqual(view.account(t.number).advances, [{ year: 2025, service_cents: 15000, heating_cents: 10000, total_cents: 25000 }]);
  // one transfer for the rest of January and all of February, then more than March
  x.pay(t, '2025-02-04', 150000);
  x.pay(t, '2025-03-04', 100000);
  await x.fetch();
  const s = x.state(t, '2025-04-01');
  assert.deepEqual(x.openBy(s), { '2025-01': 0, '2025-02': 0, '2025-03': 0 });
  assert.deepEqual([s.unapplied, s.balance], [5000, -5000]);
  const months = view.account(t.number).months.map((m) => m.status_label);
  assert.deepEqual(months, ['Bezahlt', 'Bezahlt', 'Zu viel gezahlt']);
});

test('Zahlung vor Fälligkeit und bestimmter Monat: was der Zahler nennt, sonst genau passender Betrag, sonst die älteste', () => {
  const claim = (ref, month, cents, kind = 'cold_rent') => ({ ref, month, date: `${month}-01`, due: `${month}-03`, kind, cents });
  const two = [claim('a', '2025-01', 500), claim('b', '2025-02', 700)];
  const paid = (date, cents, wish = null) => [{ type: 'payment', ref: 'z', date, cents, wish }];
  const open = (claims, money) => allocate(claims, money).claims.map((c) => c.open);
  assert.deepEqual(open([claim('b', '2025-02', 700)], paid('2025-01-28', 700)), [0]);
  assert.deepEqual(open(two, paid('2025-02-05', 700)), [500, 0]);
  assert.deepEqual(open(two, paid('2025-02-05', 600)), [0, 600]);
  assert.deepEqual(open(two, paid('2025-02-05', 500, { month: '2025-02' })), [500, 200]);
  assert.deepEqual(open([{ ...two[0], no_auto: true }, two[1]], paid('2025-02-05', 500)), [500, 200]);
});

test('automatisch nur bei einem Treffer: Name mit passendem Betrag; sonst Vorschlag, ein Klick merkt den Zahler', async () => {
  const t = booked(x.tenancy({ name: 'Anna Beispielfrau' }));
  const sure = x.pay(t, '2025-01-03', 95000, { counterparty: 'BEISPIELFRAU, ANNA', from: x.iban(910) });
  const odd = x.pay(t, '2025-02-03', 12345, { counterparty: 'Anna Beispielfrau', from: x.iban(910) });
  const office = x.pay(t, '2025-03-03', 95000, { counterparty: 'Jobcenter Musterstadt', from: x.iban(911), text: 'Leistung' });
  await x.fetch();
  assert.equal(free(sure).open_cents, 0);
  assert.equal(free(sure).shares[0].how, 'auto_name');
  assert.equal(free(odd).open_cents, 12345);
  const proposal = assign.payments({}).items.find((p) => p.payment === x.paymentOf(odd)).proposals[0];
  assert.equal(proposal.agreement, t.number);
  assert.equal(free(office).open_cents, 95000);
  assign.assign(x.paymentOf(office), { parts: [{ target: 'rent', agreement: t.number }] }, x.me);
  assert.equal(assign.payers(t.number).items.at(-1).name, 'Jobcenter Musterstadt');
  const next = x.pay(t, '2025-03-10', 5000, { counterparty: 'Jobcenter Musterstadt', from: x.iban(911) });
  await x.fetch();
  assert.equal(free(next).shares[0].how, 'auto_iban');
  assert.throws(() => assign.assign(x.paymentOf(next), { parts: [{ target: 'rent', agreement: t.number }] }, x.me), /frei/);
  assign.savePayer(t.number, { iban: x.iban(911), remove: true }, x.me);
  assert.ok(assign.payers(t.number).items.at(-1).removed_at);
});

test('zwei Mieter auf einem Konto: je Zahler eindeutig, passt sie zu beiden, nie von selbst', async () => {
  const shared = x.account();
  const a = booked(x.tenancy({ name: 'Erika Mustermann', shared, cold: 30000, service: 0, heating: 0 }));
  const b = booked(x.tenancy({ name: 'Moritz Beispiel', shared, cold: 40000, service: 0, heating: 0 }));
  const one_ = x.pay(a, '2025-01-03', 30000, { counterparty: 'Erika Mustermann', from: x.iban(920) });
  const two = x.pay(a, '2025-01-03', 40000, { counterparty: 'Moritz Beispiel', from: x.iban(921) });
  const both = x.pay(a, '2025-01-04', 70000, { counterparty: 'Erika Mustermann und Moritz Beispiel', from: x.iban(922) });
  await x.fetch();
  assert.equal(x.state(a).paid, 30000);
  assert.equal(x.state(b).paid, 40000);
  assert.equal(free(one_).open_cents + free(two).open_cents, 0);
  assert.equal(free(both).open_cents, 70000);
  // split: months, deposit as a note, not rent with a reason
  assert.throws(() => assign.assign(x.paymentOf(both), { parts: [{ target: 'not_rent', amount_cents: 100 }] }, x.me), /Grund/);
  assign.assign(x.paymentOf(both), { parts: [{ target: 'rent', agreement: a.number, amount_cents: 30000, month: '2025-02' },
    { target: 'deposit', agreement: a.number, amount_cents: 30000 }, { target: 'not_rent', amount_cents: 10000, reason: 'Privat' }] }, x.me);
  assert.deepEqual(x.openBy(x.state(a, '2025-04-01')), { '2025-01': 0, '2025-02': 0, '2025-03': 30000 });
  assert.equal(x.state(a).paid, 60000);
});

test('keine Bankbuchung doppelt; eine gelöste Zuordnung bleibt gelöst und lässt sich neu buchen', async () => {
  const t = booked(x.tenancy({ name: 'Karl Muster' }));
  const id = x.pay(t, '2025-01-03', 95000, { counterparty: 'Karl Muster', from: x.iban(930) });
  await x.fetch();
  const again = await x.fetch();
  assert.deepEqual([again.imported, again.assigned], [0, 0]);
  assert.equal(x.db.one('SELECT count(*) AS n FROM ledger_payment WHERE finance_id = ?', String(id)).n, 1);
  assert.throws(() => x.db.run("INSERT INTO ledger_payment (source, finance_id, booked_on, amount_cents, method, created_by, created_at) VALUES ('bank', ?, '2025-01-03', 1, 'bank', 'x', 'x')", String(id)), /UNIQUE/);
  assert.throws(() => assign.release(x.paymentOf(id), {}, x.me), /Grund/);
  assign.release(x.paymentOf(id), { reason: 'falsch' }, x.me);
  assert.equal((await x.fetch()).assigned, 0);
  assert.equal(x.state(t).paid, 0);
  assert.equal(free(id).shares[0].release_reason, 'falsch');
  assign.assign(x.paymentOf(id), { parts: [{ target: 'rent', agreement: t.number }] }, x.me);
  assert.equal(x.state(t).paid, 95000);
});

test('Rücklastschrift löst die Zuordnung; bei Guthaben bleibt die Rückzahlung ein Vorschlag (Auszahlung)', async () => {
  const t = booked(x.tenancy({ name: 'Rita Muster' }));
  const inId = x.pay(t, '2025-01-03', 95000, { counterparty: 'Rita Muster', from: x.iban(940) });
  await x.fetch();
  const back = x.pay(t, '2025-01-08', -95000, { counterparty: 'Rita Muster', from: x.iban(940), text: 'Rücklastschrift' });
  await x.fetch();
  assert.equal(x.state(t).paid, 0);
  assert.equal(x.state(t).balance, 285000);
  assert.equal(free(inId).open_cents + free(back).open_cents, 0);
  assign.release(x.paymentOf(back), { reason: 'doch nicht' }, x.me);
  assert.deepEqual([free(inId).open_cents, free(back).open_cents], [95000, 95000]);
  const rich = booked(x.tenancy({ name: 'Otto Muster', end: '2025-01-31' }));
  x.pay(rich, '2025-01-03', 95000, { counterparty: 'Otto Muster', from: x.iban(941) });
  x.pay(rich, '2025-01-04', 95000, { counterparty: 'Otto Muster', from: x.iban(941) });
  await x.fetch();
  const refund = x.pay(rich, '2025-01-10', -95000, { counterparty: 'Otto Muster', from: x.iban(941), text: 'zurück' });
  await x.fetch();
  assert.equal(free(refund).open_cents, 95000);
  assign.assign(x.paymentOf(refund), { parts: [{ target: 'rent', agreement: rich.number }] }, x.me);
  assert.deepEqual([x.state(rich).balance, x.state(rich).unapplied], [0, 0]);
});

test('Plattformzahlung von Hand mit Gebühr, Bankeingang wird verknüpft und zählt nicht doppelt; Storno', async () => {
  const t = booked(x.tenancy({ name: 'Lea Muster' }));
  const made = payments.manual({ agreement: t.number, booked_on: '2025-01-02', amount_cents: 95000, method: 'platform', fee_cents: 2000, text: 'Plattform', external_key: 'p1' }, x.me);
  assert.equal(payments.manual({ agreement: t.number, booked_on: '2025-01-02', amount_cents: 95000, method: 'platform', external_key: 'p1' }, x.me).duplicate, true);
  const payout = x.pay(t, '2025-01-05', 93000, { counterparty: 'Plattform GmbH', from: x.iban(950), text: 'Auszahlung' });
  await x.fetch();
  const offered = assign.payments({}).items.find((p) => p.payment === x.paymentOf(payout));
  assert.equal(offered.proposals[0].target, 'link');
  assign.assign(offered.payment, { parts: [{ target: 'link', payment: made.payment }] }, x.me);
  assert.equal(x.state(t).paid, 95000);
  assert.throws(() => payments.cancel(made.payment, { reason: 'doppelt' }, x.me), /verknüpft/);
  assert.throws(() => payments.cancel(offered.payment, { reason: 'x' }, x.me), /Bankbuchung/);
  assign.release(offered.payment, { reason: 'x' }, x.me);
  payments.cancel(made.payment, { reason: 'doppelt' }, x.me);
  assert.equal(x.state(t).paid, 0);
  assert.throws(() => payments.cancel(made.payment, { reason: 'doppelt' }, x.me), /schon storniert/);
  const cash = payments.manual({ agreement: t.number, booked_on: '2025-01-09', amount_cents: 1000, method: 'cash' }, x.me);
  const note = payments.manual({ agreement: t.number, booked_on: '2025-01-09', amount_cents: 50000, method: 'cash', purpose: 'deposit' }, x.me);
  assert.ok(cash.payment && note.payment);
  assert.equal(x.state(t).paid, 1000);
});

test('Buchungsbeginn nachträglich: ältere Zahlungen stecken im Anfangssaldo und zählen nicht doppelt', async () => {
  const t = booked(x.tenancy({ name: 'Nora Muster' }));
  const early = x.pay(t, '2025-01-03', 95000, { counterparty: 'Nora Muster', from: x.iban(960) });
  await x.fetch();
  require('../lib/ledger-account-settings').save(t.number, { ledger_from: '2025-03', version: 0 }, x.me);
  assert.deepEqual([x.state(t).paid, x.state(t).balance], [0, 95000]);
  assign.release(x.paymentOf(early), { reason: 'alt' }, x.me);
  assert.throws(() => assign.assign(x.paymentOf(early), { parts: [{ target: 'rent', agreement: t.number }] }, x.me), /vor dem Buchungsbeginn/);
  assert.equal(view.account(t.number).history.length > 0, true);
});
