'use strict';
/** Deposit settlements, the suggested retention for open service charges and the hints around them. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const utility = require('../lib/utility');
const { reverse, reverseSettlement } = require('../lib/deposits');
const { dossier } = require('../lib/dossier');
const { suggestions } = require('../lib/retention');
const { today, addDays } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
const now = today();
const year = Number(now.slice(0, 4));
let building; let account; let n = 0;

before(() => {
  building = make('building', { property: make('property', { name: 'WEG Musterstraße' }), street: 'Musterstraße', house_no: '3a' });
  account = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Kautionen', iban: 'DE02120300000000202051', kind: 'deposit' });
});

/** A tenancy with a paid cash deposit; released statements by { year: advance per month } so that the result is known. */
function tenancy({ start_on = `${year - 5}-01-01`, end_on = null, paid = 210000, results = {} } = {}) {
  n += 1;
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on, ...(end_on ? { end_on } : {}), children: { agreement_unit: [{ unit }] } });
  for (const [y, result] of Object.entries(results)) {
    // the costs of the year are the wanted result, nothing was paid in advance
    const costs = make('cost_statement', { unit, period_from: `${y}-01-01`, period_to: `${y}-12-31`, source: 'weg', status: 'complete' });
    make('cost_item', { cost_statement: costs, cost_type: 'water', amount_cents: Math.max(0, result) });
    const draft = utility.saveDraft(agreement, { year: y, paid_override_cents: Math.max(0, -result) }, me);
    utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' }, me);
  }
  const deposit = make('deposit', { agreement, kind: 'cash', target_cents: paid, bank_account: account });
  make('deposit_movement', { deposit, kind: 'payment', amount_cents: paid, booked_on: start_on });
  return { unit, agreement, deposit };
}
const claim = (deposit, amount_cents, more = {}) => make('deposit_claim', { deposit, reason: 'damage', amount_cents, basis: 'Protokoll', status: 'determined', ...more });
const suggested = (t) => suggestions(t.deposit).map((s) => [s.year, s.months, s.amount_cents]);
const codes = (t) => get('deposit', t.deposit).notices.map((x) => x.code);

test('suggestion: highest back payment of the last three released statements, months of the year of move-out, rounded up to 50 €', () => {
  const t = tenancy({ end_on: `${year - 1}-10-31`, results: { [year - 5]: 99000, [year - 4]: 41230, [year - 3]: -5000, [year - 2]: 20000 } });
  assert.deepEqual(suggested(t), [[year - 1, 10, 35000]], 'the fourth year back does not count; 412,30 € × 10/12 = 343,58 €');
  assert.match(suggestions(t.deposit)[0].way, /412,30 € × 10\/12 = 343,58 €.*350,00 €/);
  assert.deepEqual(get('deposit', t.deposit).utility_suggestions, suggestions(t.deposit));
});

test('suggestion: 150 € at least and with only credits or no statement; one row per open year', () => {
  assert.deepEqual(suggested(tenancy({ end_on: `${year - 1}-02-10`, results: { [year - 2]: -1000 } })), [[year - 1, 2, 15000]]);
  assert.deepEqual(suggested(tenancy({ end_on: `${year}-03-31` })), [[year - 1, 12, 15000], [year, 3, 15000]]);
  assert.deepEqual(suggested(tenancy({ end_on: `${year - 1}-01-31`, results: { [year - 2]: 24000 } })), [[year - 1, 1, 15000]], 'never below 150 €');
});

test('suggestion: at most half of the deposit and never more than is left after determined claims', () => {
  const t = tenancy({ end_on: `${year - 1}-12-31`, paid: 100000, results: { [year - 2]: 200000 } });
  assert.deepEqual(suggested(t), [[year - 1, 12, 50000]]);
  claim(t.deposit, 80000);
  assert.deepEqual(suggested(t), [[year - 1, 12, 20000]]);
  claim(t.deposit, 30000);
  assert.deepEqual(suggested(t), [[year - 1, 12, 0]]);
});

test('no suggestion while the tenancy has no end, for a flat rate, or for a year that is already held back', () => {
  assert.deepEqual(suggested(tenancy()), []);
  const flat = tenancy({ end_on: `${year - 1}-12-31` });
  change('agreement', flat.agreement, { utility_arrangement: 'flat_rate', heating_arrangement: 'flat_rate' });
  assert.deepEqual(suggested(flat), []);
  const held = tenancy({ end_on: `${year - 1}-12-31` });
  claim(held.deposit, 30000, { reason: 'utilities', year: year - 1, status: 'reserved' });
  assert.deepEqual(suggested(held), []);
});

test('hints: statement is there, deadline has passed, not settled after six months only with something to pay out', () => {
  const there = tenancy({ end_on: `${year - 1}-12-31`, results: { [year - 1]: 100 } });
  claim(there.deposit, 10000, { reason: 'utilities', year: year - 1, status: 'reserved' });
  assert.ok(codes(there).includes('retention_statement'));
  const late = tenancy({ end_on: `${year - 3}-12-31`, paid: 10000 });
  claim(late.deposit, 10000, { reason: 'utilities', year: year - 3, status: 'reserved' });
  assert.ok(codes(late).includes('retention_deadline'));
  assert.ok(!codes(late).includes('overdue'), 'everything is held back, nothing to pay out');
  const open = tenancy({ end_on: `${year - 3}-12-31` });
  assert.ok(codes(open).includes('overdue'));
  const g = tenancy({ end_on: `${year - 3}-12-31` });
  assert.ok(codes(g).includes('overdue'));
});

test('a settlement keeps the amounts of its day and never changes; several per deposit; storno', () => {
  const t = tenancy({ end_on: addDays(now, -20), paid: 150000 });
  make('deposit_movement', { deposit: t.deposit, kind: 'interest', amount_cents: 1200, booked_on: addDays(now, -5) });
  claim(t.deposit, 20000, { reason: 'arrears' });
  claim(t.deposit, 10000);
  claim(t.deposit, 30000, { reason: 'utilities', year, status: 'reserved' });
  claim(t.deposit, 500, { reason: 'other' });
  refuses(() => make('deposit_settlement', { deposit: t.deposit, settled_on: now, payout_cents: 1 }), /berechnet/);
  refuses(() => make('deposit_settlement', { deposit: t.deposit, settled_on: addDays(now, 1) }), /Zukunft/);
  const first = make('deposit_settlement', { deposit: t.deposit, settled_on: now, document_ref: 'D000009' });
  assert.match(first, /^KA-\d{4}$/);
  const amounts = (x) => ['balance_cents', 'arrears_cents', 'damage_cents', 'utility_cents', 'other_cents', 'payout_cents', 'back_claim_cents'].map((k) => get('deposit_settlement', x)[k]);
  assert.deepEqual(amounts(first), [151200, 20000, 10000, 30000, 500, 90700, 0]);
  refuses(() => change('deposit_settlement', first, { note: 'x' }), /storniert/);
  refuses(() => db.run('UPDATE deposit_settlement SET payout_cents = 1 WHERE number = ?', first), /IMMUTABLE/);
  refuses(() => db.run('DELETE FROM deposit_settlement'), /IMMUTABLE/);
  refuses(() => db.run('INSERT OR REPLACE INTO deposit_settlement SELECT * FROM deposit_settlement WHERE number = ?', first), /IMMUTABLE/);
  claim(t.deposit, 200000);
  // the payout of the first is booked before there is a second settlement
  make('deposit_movement', { deposit: t.deposit, kind: 'refund', amount_cents: 90700, booked_on: now, from_account: account });
  const second = make('deposit_settlement', { deposit: t.deposit, settled_on: now });
  assert.deepEqual(amounts(second).slice(-2), [0, 170000], 'asked for: determined claims above the balance, never reserved ones');
  assert.deepEqual(amounts(first), [151200, 20000, 10000, 30000, 500, 90700, 0], 'the first one stays');
  assert.deepEqual(dossier('deposit', t.deposit).settlements.map((s) => s.number), [second, first]);
  refuses(() => reverseSettlement(first, {}, me), /Grund/);
  const counter = reverseSettlement(first, { note: 'falscher Rückstand' }, me);
  assert.deepEqual([counter.reverses, get('deposit_settlement', first).reversed_by], [first, counter.number]);
  refuses(() => reverseSettlement(first, { note: 'x' }, me), /schon storniert/);
  refuses(() => reverseSettlement(counter.number, { note: 'x' }, me), /Storno/);
});

test('a guarantee is returned, not settled; a settlement keeps its deposit', () => {
  const t = tenancy();
  const g = make('deposit', { agreement: t.agreement, kind: 'guarantee', target_cents: 1000 });
  refuses(() => make('deposit_settlement', { deposit: g, settled_on: now }), /Bürgschaft/);
  const paid = dossier('deposit', t.deposit).movements[0].number;
  const settled = make('deposit_settlement', { deposit: t.deposit, settled_on: now });
  reverse(paid, {}, me);
  const archive = () => r.archive('deposit', t.deposit, { version: get('deposit', t.deposit).version }, me);
  refuses(archive, /Erst Kautionsabrechnung stornieren/);
  reverseSettlement(settled, { note: 'x' }, me);
  assert.equal(archive().archived, true);
});

test('the guarantor stands at the deposit, not among the parties of the agreement', () => {
  const t = tenancy();
  refuses(() => make('agreement_party', { agreement: t.agreement, role: 'guarantor', contact_ref: 'C000002' }), /unbekannter Wert/);
});
