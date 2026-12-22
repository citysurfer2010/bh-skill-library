'use strict';
/** Deposits with their movements and claims: every sum and every lock. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const { reverse } = require('../lib/deposits');
const { list } = require('../lib/lists');
const { dossier, unitDossier } = require('../lib/dossier');
const { today, addDays, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
const now = today();
const NEGATIVE = /nicht negativ/;
let n = 0; let building; let rentAccount; let cashAccount; let other;

before(() => {
  const property = make('property', { name: 'WEG Musterstraße' });
  building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
  cashAccount = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Kautionen', iban: 'DE02120300000000202051', kind: 'deposit' });
  rentAccount = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000', kind: 'current' });
  other = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Zweitkonto', iban: 'DE02500105170137075030', kind: 'savings' });
});

function tenancy(more = {}) {
  n += 1;
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', ...more, children: { agreement_unit: [{ unit }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }], term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: '2024-01-01' }] } });
  return { unit, agreement };
}
const deposit = (body = {}, t = tenancy()) => ({ ...t, number: make('deposit', { agreement: t.agreement, kind: 'cash', target_cents: 210000, bank_account: cashAccount, ...body }) });
const move = (d, kind, amount_cents, more = {}) => make('deposit_movement', { deposit: d.number, kind, amount_cents, booked_on: '2024-02-01', ...more });
const state = (d) => get('deposit', d.number);
const sums = (d) => { const s = state(d); return [s.received_cents, s.missing_cents, s.balance_cents, s.status_label]; };
const claim = (d, amount_cents, status = 'determined', more = {}) => make('deposit_claim', { deposit: d.number, reason: 'damage', amount_cents, basis: 'Protokoll der Übergabe', status, ...more });

test('a deposit has a number and the fields of its kind', () => {
  const d = deposit({ installments: 3, due_on: '2024-01-01' });
  assert.match(d.number, /^KT-\d{4}$/);
  assert.equal(state(d).labels.kind, 'Barkaution');
  refuses(() => change('deposit', d.number, { installments: 4 }), /Bereich/);
  refuses(() => change('deposit', d.number, { guarantor_ref: 'C000005' }), /nur bei einer Bürgschaft/);
  refuses(() => db.run("UPDATE deposit SET guarantor_ref = 'C000005' WHERE number = ?", d.number), /CHECK/);
  const g = deposit({ kind: 'guarantee', bank_account: null, guarantor_ref: 'C000005', guarantor_label: 'Beispielbank' });
  assert.equal(change('deposit', g.number, { guarantor_ref: 'C000006' }).guarantor_label, null);
});

test('target, received, missing and balance with their states', () => {
  const d = deposit();
  assert.deepEqual(sums(d), [0, 210000, 0, 'Offen']);
  move(d, 'payment', 70000);
  assert.deepEqual(sums(d), [70000, 140000, 70000, 'Teilweise eingegangen']);
  move(d, 'payment', 140000);
  assert.deepEqual(sums(d), [210000, 0, 210000, 'Vollständig']);
  move(d, 'interest', 500);
  assert.deepEqual(sums(d), [210000, 0, 210500, 'Vollständig'], 'interest is part of the balance, not of what the tenant paid');
  move(d, 'payment', 100);
  assert.equal(state(d).missing_cents, 0, 'never negative');
  assert.deepEqual(state(d).balances, [{ account: cashAccount, label: 'Kautionen', iban_short: 'DE02 … 2051', balance_cents: 210600 }]);
});

test('a movement needs the accounts of its kind and refuses the others', () => {
  const d = deposit();
  const paid = move(d, 'payment', 1000);
  assert.equal(get('deposit_movement', paid).to_account, cashAccount, 'the planned account is filled in');
  refuses(() => move(d, 'payment', 1000, { from_account: cashAccount }), /Von-Konto/);
  refuses(() => move(d, 'refund', 500, { from_account: cashAccount, to_account: other }), /Auf-Konto/);
  refuses(() => move(d, 'transfer', 500, { from_account: cashAccount }), /Auf-Konto/);
  refuses(() => move(d, 'transfer', 500, { to_account: other }), /Von-Konto/);
  refuses(() => move(d, 'transfer', 500, { from_account: other, to_account: other }), /verschieden/);
  refuses(() => move(d, 'refund', 500), /Von-Konto/);
  refuses(() => move(d, 'offset', 500, { from_account: cashAccount }), /Einbehalt/);
  refuses(() => move(d, 'refund', 500, { from_account: cashAccount, claim: claim(d, 500) }), /Einbehalt/);
  refuses(() => move(d, 'payment', 0), /Bereich/);
  refuses(() => move(deposit({ bank_account: null }), 'payment', 1000), /Auf-Konto/);
  refuses(() => db.run("INSERT INTO deposit_movement (deposit, kind, amount_cents, booked_on, to_account, created_by, created_at, updated_by, updated_at) VALUES (1, 'refund', 1, '2024-01-01', 1, 'a', 'a', 'a', 'a')"), /CHECK/);
});

test('the balance of a deposit and of each account is never negative', () => {
  const d = deposit();
  const paid = move(d, 'payment', 100000);
  move(d, 'transfer', 40000, { from_account: cashAccount, to_account: other });
  refuses(() => move(d, 'refund', 70000, { from_account: cashAccount }), NEGATIVE);
  refuses(() => move(d, 'refund', 50000, { from_account: other }), NEGATIVE);
  refuses(() => move(d, 'transfer', 40001, { from_account: other, to_account: cashAccount }), NEGATIVE);
  refuses(() => move(d, 'refund', 1, { from_account: rentAccount }), NEGATIVE);
  move(d, 'refund', 60000, { from_account: cashAccount });
  move(d, 'refund', 40000, { from_account: other });
  assert.deepEqual([state(d).balance_cents, state(d).balances, state(d).status_label], [0, [], 'Aufzufüllen'], 'the tenancy still runs');
  refuses(() => reverse(paid, {}, me), NEGATIVE);
});

test('guarantee: received and returned, no money on an account', () => {
  const d = deposit({ kind: 'guarantee', bank_account: null });
  refuses(() => move(d, 'payment', 100, { to_account: cashAccount }), /Art der Kaution/);
  refuses(() => move(deposit(), 'guarantee_in', 100), /Art der Kaution/);
  refuses(() => move(d, 'guarantee_in', 100, { to_account: cashAccount }), /Auf-Konto/);
  move(d, 'guarantee_in', 210000);
  assert.deepEqual(sums(d), [210000, 0, 210000, 'Vollständig']);
  refuses(() => move(d, 'guarantee_out', 210001), NEGATIVE);
  move(d, 'guarantee_out', 210000);
  assert.deepEqual(sums(d), [210000, 0, 0, 'Aufzufüllen']);
});

test('movements are reversed by a counter booking, never changed or removed', () => {
  const d = deposit();
  const paid = move(d, 'payment', 100000);
  refuses(() => change('deposit_movement', paid, { amount_cents: 1 }), /storniert/);
  refuses(() => r.archive('deposit_movement', paid, { version: 1 }, me), /storniert/);
  refuses(() => db.run('UPDATE deposit_movement SET amount_cents = 1 WHERE number = ?', paid), /IMMUTABLE/);
  refuses(() => db.run('DELETE FROM deposit_movement'), /IMMUTABLE/);
  refuses(() => db.run('INSERT OR REPLACE INTO deposit_movement SELECT * FROM deposit_movement WHERE number = ?', paid), /IMMUTABLE/);
  refuses(() => make('deposit_movement', { deposit: d.number, kind: 'payment', amount_cents: 5, booked_on: now, to_account: cashAccount, reverses: paid }), /Gegenbuchung/);
  const counter = reverse(paid, { note: 'Fehlbuchung' }, me);
  assert.deepEqual([counter.reverses, counter.booked_on, counter.amount_cents], [paid, now, 100000]);
  assert.deepEqual([get('deposit_movement', paid).reversed_by, state(d).received_cents, state(d).balance_cents, state(d).status_label], [counter.number, 0, 0, 'Offen']);
  refuses(() => reverse(paid, {}, me), /schon storniert/);
  refuses(() => reverse(counter.number, {}, me), /Gegenbuchung/);
});

test('claims: reason, basis and year; reserved, payable and claim above the balance', () => {
  const d = deposit();
  move(d, 'payment', 100000);
  refuses(() => claim(d, 100, 'reserved', { reason: 'utilities' }), /Jahr/);
  refuses(() => claim(d, 100, 'reserved', { basis: '' }), /Begründung/);
  refuses(() => db.run("INSERT INTO deposit_claim (deposit, reason, amount_cents, basis, status, created_by, created_at, updated_by, updated_at) VALUES (1, 'utilities', 1, 'x', 'reserved', 'a', 'a', 'a', 'a')"), /CHECK/);
  const first = make('deposit_claim', { deposit: d.number, reason: 'utilities', year: 2025, amount_cents: 30000, basis: 'Abrechnung steht aus' });
  assert.equal(get('deposit_claim', first).status, 'reserved');
  assert.deepEqual([state(d).reserved_cents, state(d).payable_cents, state(d).back_claim_cents], [30000, 70000, 0]);
  const second = claim(d, 90000);
  assert.deepEqual([state(d).reserved_cents, state(d).payable_cents, state(d).back_claim_cents], [120000, 0, 0], 'only determined claims can be asked for: 900 of 1000 is covered');
  const third = claim(d, 30000);
  assert.equal(state(d).back_claim_cents, 20000, 'the reserved 300 never count towards it');
  change('deposit_claim', third, { status: 'released' });
  change('deposit_claim', second, { status: 'released' });
  assert.equal(state(d).reserved_cents, 30000);
});

test('offset only against a determined claim of this deposit and at most its amount', () => {
  const d = deposit();
  move(d, 'payment', 100000);
  const open = claim(d, 30000, 'reserved');
  const offset = (amount, c, more = {}) => move(d, 'offset', amount, { from_account: cashAccount, claim: c, ...more });
  refuses(() => offset(100, open), /festgestellten Einbehalt/);
  change('deposit_claim', open, { status: 'determined' });
  refuses(() => offset(30001, open), /höchstens/);
  const foreign = deposit();
  refuses(() => offset(100, claim(foreign, 500)), /festgestellten Einbehalt/);
  const first = offset(20000, open);
  refuses(() => offset(10001, open), /höchstens/);
  assert.deepEqual([state(d).balance_cents, state(d).reserved_cents, state(d).payable_cents], [80000, 10000, 70000]);
  assert.deepEqual([get('deposit_claim', open).offset_cents, get('deposit_claim', open).open_cents], [20000, 10000]);
  refuses(() => change('deposit_claim', open, { status: 'released' }), /schon verrechnet/);
  refuses(() => change('deposit_claim', open, { amount_cents: 19999 }), /schon verrechnet/);
  refuses(() => r.archive('deposit_claim', open, { version: get('deposit_claim', open).version }, me), /Erst/);
  change('deposit_claim', open, { amount_cents: 20000 });
  reverse(first, {}, me);
  r.archive('deposit_claim', open, { version: get('deposit_claim', open).version }, me);
  refuses(() => offset(1, claim(d, 1, 'released')), /festgestellten Einbehalt/);
});

test('ended tenancy: In Abrechnung while money is there, then Abgerechnet; kind stays once something moved', () => {
  const d = deposit({}, tenancy({ end_on: addDays(now, -10) }));
  move(d, 'payment', 210000);
  assert.equal(state(d).status_label, 'In Abrechnung');
  refuses(() => change('deposit', d.number, { kind: 'pledge' }), /bleiben/);
  refuses(() => change('deposit', d.number, { agreement: tenancy().agreement }), /bleiben/);
  move(d, 'refund', 210000, { from_account: cashAccount });
  assert.equal(state(d).status_label, 'Abgerechnet');
});

test('a deposit or agreement with effective movements stays; with all reversed it can be archived', () => {
  const d = deposit();
  const paid = move(d, 'payment', 100);
  const archive = (object, number) => r.archive(object, number, { version: get(object, number).version }, me);
  refuses(() => archive('deposit', d.number), /Erst Kautionsbewegung/);
  refuses(() => archive('agreement', d.agreement), /Erst Kautionsbewegung/);
  reverse(paid, {}, me);
  assert.equal(archive('deposit', d.number).archived, true);
  refuses(() => move(d, 'payment', 100), /archiviert/);
});

test('notices never block: over three rents, wrong account, unknown account, not settled after six months', () => {
  const codes = (d) => state(d).notices.map((x) => x.code);
  const d = deposit({ target_cents: 210000 });
  assert.deepEqual(codes(d), []);
  change('deposit', d.number, { target_cents: 210001 });
  assert.deepEqual(codes(d), ['over_limit']);
  const two = deposit({ target_cents: 200000 });
  deposit({ kind: 'guarantee', bank_account: null, target_cents: 20000 }, two);
  assert.deepEqual(codes(two), ['over_limit'], 'all deposits of the agreement count together');

  const wrong = deposit({ bank_account: rentAccount });
  move(wrong, 'payment', 1000);
  assert.deepEqual(codes(wrong), ['wrong_account']);
  make('account_assignment', { bank_account: rentAccount, unit: wrong.unit, purpose: 'deposit' });
  assert.deepEqual(codes(wrong), [], 'an account assigned for deposits is fine');

  const old = deposit({}, tenancy({ end_on: addDays(addMonths(now, -6), -1) }));
  move(old, 'payment', 1000);
  assert.deepEqual(codes(old), ['overdue']);
});

test('money without a known account is shown and can be booked onto one', () => {
  const d = deposit({ bank_account: null });
  db.run("INSERT INTO deposit_movement (number, deposit, kind, amount_cents, booked_on, created_by, created_at, updated_by, updated_at) VALUES ('KB-9001', ?, 'payment', 5000, '2024-01-01', 'a', 'a', 'a', 'a')", get('deposit', d.number).id);
  assert.deepEqual(state(d).balances, [{ account: null, label: 'Konto unbekannt', iban_short: null, balance_cents: 5000 }]);
  assert.ok(state(d).notices.some((x) => x.code === 'unknown_account'));
  refuses(() => move(d, 'transfer', 5001, { to_account: cashAccount }), /Von-Konto/);
  move(d, 'transfer', 5000, { to_account: cashAccount });
  assert.deepEqual(state(d).balances.map((x) => [x.account, x.balance_cents]), [[cashAccount, 5000]]);
});

test('list Kautionen with views and totals, also per account', () => {
  const all = list('deposits', { view: 'all' });
  assert.deepEqual(all.views.map((v) => v.key), ['all', 'open', 'complete', 'settling', 'withheld', 'wrong_account', 'settled']);
  const count = Object.fromEntries(all.views.map((v) => [v.key, v.count]));
  for (const k of ['open', 'complete', 'settling', 'withheld', 'settled']) assert.ok(count[k] > 0, k);
  const sum = (k) => all.items.reduce((s, x) => s + x[k], 0);
  assert.deepEqual([all.summary.target_cents, all.summary.received_cents, all.summary.balance_cents], [sum('target_cents'), sum('received_cents'), sum('balance_cents')]);
  const onCash = all.summary.by_account.find((a) => a.account === cashAccount);
  assert.equal(onCash.balance_cents, all.items.flatMap((x) => x.balances).filter((b) => b.account === cashAccount).reduce((s, b) => s + b.balance_cents, 0));
  const row = all.items[0];
  for (const k of ['number', 'tenants', 'units_text', 'kind_label', 'target_cents', 'received_cents', 'difference_cents', 'balance_cents', 'account_label', 'reserved_cents', 'status_label']) assert.ok(k in row, k);
  const one = list('deposits', { view: 'all', limit: 1 });
  assert.equal(one.summary.target_cents, all.summary.target_cents, 'totals are of the view, not of the page');
});

test('agreement, unit and bank account show their deposits; the account with the sum lying there', () => {
  const d = deposit({ bank_account: other });
  move(d, 'payment', 4200);
  claim(d, 100);
  const own = dossier('deposit', d.number);
  assert.deepEqual([own.record.number, own.movements.length, own.claims.length, own.agreement.number, own.units[0].number], [d.number, 1, 1, d.agreement, d.unit]);
  assert.ok(own.events.length >= 3);
  assert.deepEqual(dossier('agreement', d.agreement).deposits.map((x) => x.number), [d.number]);
  assert.deepEqual(unitDossier(d.unit).deposits.map((x) => x.number), [d.number]);
  assert.deepEqual(unitDossier(d.unit).agreements[0].deposits.map((x) => x.number), [d.number]);
  const account = dossier('bank_account', other);
  assert.ok(account.deposits.some((x) => x.number === d.number));
  assert.equal(account.deposit_balance_cents, account.deposits.reduce((s, x) => s + x.balances.filter((b) => b.account === other).reduce((n2, b) => n2 + b.balance_cents, 0), 0));
  refuses(() => r.archive('bank_account', other, { version: get('bank_account', other).version }, me), /Erst/);
});

test('an agreement can say that no deposit is agreed', () => {
  const t = tenancy();
  assert.equal(change('agreement', t.agreement, { no_deposit: true }).no_deposit, true);
  refuses(() => deposit({}, t), /keine Kaution/);
  refuses(() => change('agreement', deposit().agreement, { no_deposit: true }), /keine Kaution/);
});
