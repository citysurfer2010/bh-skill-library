'use strict';
/** The locks of the deposits, straight against the database, and the rules added after the review. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const { reverse } = require('../lib/deposits');
const { list } = require('../lib/lists');
const { dossier } = require('../lib/dossier');
const { today, addDays, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const archive = (object, number) => r.archive(object, number, { version: get(object, number).version }, me);
const now = today();
let n = 0; let building; let cash; let other;

before(() => {
  const property = make('property', { name: 'WEG Musterstraße' });
  building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
  cash = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Kautionen', iban: 'DE02120300000000202051', kind: 'deposit' });
  other = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Zweitkonto', iban: 'DE02500105170137075030', kind: 'deposit' });
});

function tenancy(more = {}, parties = [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }]) {
  n += 1;
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', ...more, children: { agreement_unit: [{ unit }], agreement_party: parties,
    term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: more.start_on || '2024-01-01' }] } });
  return { unit, agreement };
}
const deposit = (body = {}, t = tenancy()) => ({ ...t, number: make('deposit', { agreement: t.agreement, kind: 'cash', target_cents: 210000, bank_account: cash, ...body }) });
const move = (d, kind, amount_cents, more = {}) => make('deposit_movement', { deposit: d.number, kind, amount_cents, booked_on: '2024-02-01', ...more });
const state = (d) => get('deposit', d.number);
const codes = (d) => state(d).notices.map((x) => x.code);
const claim = (d, amount_cents, more = {}) => make('deposit_claim', { deposit: d.number, reason: 'damage', amount_cents, basis: 'Protokoll', status: 'determined', ...more });
const idOf = (table, number) => db.one(`SELECT id FROM ${table} WHERE number = ?`, number).id;
const WHO = { created_by: 'a', created_at: 'x', updated_by: 'a', updated_at: 'x' };
/** A row written past the app. */
function raw(table, row, verb = 'INSERT') {
  const all = { ...row, ...WHO }; const keys = Object.keys(all);
  return db.run(`${verb} INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => all[k]));
}
const booking = (d, more) => ({ deposit: idOf('deposit', d.number), kind: 'payment', amount_cents: 100, booked_on: '2024-02-01', to_account: idOf('bank_account', cash), ...more });

test('giving the number changes the number and nothing else', () => {
  const d = deposit();
  raw('deposit_movement', booking(d, { external_key: 'empty-number' }));
  const where = "WHERE external_key = 'empty-number'";
  for (const set of ['amount_cents = 1', 'booked_on = \'2024-03-01\'', 'note = \'x\'', 'to_account = NULL', 'deposit = deposit + 1', 'created_by = \'b\'', 'id = id + 1000', 'archived_at = \'x\'']) {
    assert.throws(() => db.run(`UPDATE deposit_movement SET ${set} ${where}`), /IMMUTABLE/, set);
    assert.throws(() => db.run(`UPDATE deposit_movement SET number = 'KB-7001', ${set} ${where}`), /IMMUTABLE/, `number and ${set}`);
  }
  const taken = db.one('SELECT number FROM deposit_movement WHERE number IS NOT NULL LIMIT 1') || { number: move(d, 'payment', 1) };
  assert.throws(() => db.run(`UPDATE OR REPLACE deposit_movement SET number = ? ${where}`, taken.number), /IMMUTABLE/);
  db.run(`UPDATE deposit_movement SET number = 'KB-7001' ${where}`);
  assert.throws(() => db.run(`UPDATE deposit_movement SET number = 'KB-7002' ${where}`), /IMMUTABLE/);
});

test('movements are never archived and have exactly one counter booking, numbered or not', () => {
  const d = deposit();
  const paid = move(d, 'payment', 1000);
  assert.throws(() => raw('deposit_movement', booking(d, { archived_at: 'x' })), /IMMUTABLE/);
  assert.throws(() => db.run("UPDATE deposit_movement SET archived_at = 'x' WHERE number = ?", paid), /IMMUTABLE/);
  const counter = booking(d, { amount_cents: 1000, reverses: idOf('deposit_movement', paid), booked_on: now });
  raw('deposit_movement', counter);
  assert.throws(() => raw('deposit_movement', counter), /IMMUTABLE/);
  assert.throws(() => raw('deposit_movement', counter, 'INSERT OR REPLACE'), /IMMUTABLE/);
});

test('REPLACE cannot swap a deposit or a claim, with or without a number', () => {
  const d = deposit();
  const c = claim(d, 100);
  for (const [table, number] of [['deposit', d.number], ['deposit_claim', c]]) {
    assert.throws(() => db.run(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table} WHERE number = ?`, number), /IMMUTABLE/, table);
    const row = db.one(`SELECT * FROM ${table} WHERE number = ?`, number);
    delete row.id;
    assert.throws(() => raw(table, { ...row }, 'INSERT OR REPLACE'), /IMMUTABLE/, `${table} by number`);
    raw(table, { ...row, number: null, external_key: `k-${table}` });
    assert.throws(() => raw(table, { ...row, number: null, external_key: `k-${table}`, created_by: 'a' }, 'INSERT OR REPLACE'), /IMMUTABLE/, `${table} by key`);
    assert.throws(() => db.run(`UPDATE OR REPLACE ${table} SET number = ? WHERE external_key = ?`, number, `k-${table}`), /IMMUTABLE/, `${table} update`);
    db.run(`DELETE FROM ${table} WHERE external_key = ?`, `k-${table}`);
  }
});

test('no archiving with a balance and no booking on what is archived', () => {
  const d = deposit();
  move(d, 'payment', 500);
  assert.throws(() => db.run("UPDATE deposit SET archived_at = 'x' WHERE number = ?", d.number), /BALANCE/);
  assert.throws(() => db.run("UPDATE agreement SET archived_at = 'x' WHERE number = ?", d.agreement), /BALANCE/);
  const empty = deposit();
  db.run("UPDATE deposit SET archived_at = 'x' WHERE number = ?", empty.number);
  assert.throws(() => raw('deposit_movement', booking(empty)), /ARCHIVED/);
  const gone = deposit();
  db.run("UPDATE agreement SET archived_at = 'x' WHERE number = ?", gone.agreement);
  assert.throws(() => raw('deposit_movement', booking(gone)), /ARCHIVED/);
});

test('amounts are whole cents up to a highest value', () => {
  const d = deposit();
  const c = claim(d, 100);
  for (const bad of [1.5, 1000000001]) {
    assert.throws(() => db.run('UPDATE deposit SET target_cents = ? WHERE number = ?', bad, d.number), /CHECK/);
    assert.throws(() => db.run('UPDATE deposit_claim SET amount_cents = ? WHERE number = ?', bad, c), /CHECK/);
    assert.throws(() => raw('deposit_movement', booking(d, { amount_cents: bad })), /CHECK/);
  }
  assert.throws(() => move(d, 'payment', 1000000001), /Bereich/);
  assert.throws(() => change('deposit', d.number, { target_cents: 1.5 }), /ganzen Cent/);
});

test('no booking in the future', () => {
  const d = deposit();
  assert.throws(() => move(d, 'payment', 100, { booked_on: addDays(now, 1) }), /Zukunft/);
  assert.throws(() => raw('deposit_movement', booking(d, { booked_on: addDays(now, 3) })), /FUTURE/);
});

test('the balance is never negative in the order of the booking dates, per deposit and account', () => {
  const d = deposit();
  const first = move(d, 'payment', 1000, { booked_on: '2024-03-01' });
  assert.throws(() => move(d, 'refund', 500, { from_account: cash, booked_on: '2024-02-01' }), /zeitlich/);
  assert.throws(() => raw('deposit_movement', booking(d, { kind: 'refund', to_account: null, from_account: idOf('bank_account', cash), booked_on: '2024-02-01' })), /TIMELINE/);
  assert.throws(() => move(d, 'transfer', 500, { from_account: cash, to_account: other, booked_on: '2024-02-29' }), /zeitlich/);
  move(d, 'transfer', 400, { from_account: cash, to_account: other, booked_on: '2024-03-01' });
  assert.throws(() => move(d, 'refund', 100, { from_account: other, booked_on: '2024-02-01' }), /zeitlich/);
  move(d, 'refund', 600, { from_account: cash, booked_on: '2024-04-01' });
  move(d, 'payment', 1000, { booked_on: '2024-05-01' });
  // the later payment would cover it today, but not on the day of the refund
  assert.throws(() => reverse(first, {}, me), /nicht negativ/);
});

test('a counter booking is not dated before what it reverses', () => {
  const d = deposit();
  const paid = move(d, 'payment', 1000, { booked_on: '2024-03-01' });
  assert.throws(() => reverse(paid, { booked_on: '2024-02-28' }, me), /vor der stornierten/);
  assert.throws(() => raw('deposit_movement', booking(d, { amount_cents: 1000, reverses: idOf('deposit_movement', paid), booked_on: '2024-02-28' })), /REVERSAL/);
  reverse(paid, { booked_on: '2024-03-01' }, me);
});

test('running balance per movement leaves reversed pairs out', () => {
  const d = deposit();
  const a = move(d, 'payment', 1000, { booked_on: '2024-02-01' });
  const b = move(d, 'refund', 300, { from_account: cash, booked_on: '2024-03-01' });
  reverse(b, {}, me);
  const c = move(d, 'payment', 50, { booked_on: '2024-04-01' });
  assert.deepEqual([a, b, c].map((x) => get('deposit_movement', x).balance_after_cents), [1000, null, 1050]);
});

test('withheld only while something is open', () => {
  const d = deposit();
  move(d, 'payment', 1000);
  const c = claim(d, 100);
  const listed = () => list('deposits', { view: 'withheld', q: d.number }).total;
  assert.equal(listed(), 1);
  move(d, 'offset', 100, { from_account: cash, claim: c });
  assert.equal(listed(), 0);
});

test('running tenancy: refill after offset or refund; settled only once it ended', () => {
  const d = deposit();
  move(d, 'payment', 210000);
  move(d, 'offset', 10000, { from_account: cash, claim: claim(d, 10000) });
  assert.deepEqual([state(d).status, state(d).status_label, state(d).refill_cents], ['refill', 'Aufzufüllen', 10000]);
  assert.equal(list('deposits', { view: 'open', q: d.number }).items[0].refill_cents, 10000);
  move(d, 'refund', 200000, { from_account: cash });
  assert.deepEqual([state(d).status, state(d).refill_cents], ['refill', 210000]);
  move(d, 'payment', 210000);
  assert.deepEqual([state(d).status, state(d).refill_cents], ['complete', 0]);
});

test('guarantee: called on a determined claim, nothing payable, to be returned, kept apart in the totals', () => {
  const d = deposit({ kind: 'guarantee', bank_account: null }, tenancy({ end_on: addDays(now, -5) }));
  move(d, 'guarantee_in', 200000);
  assert.deepEqual([state(d).payable_cents, state(d).to_return], [null, true]);
  assert.throws(() => move(d, 'guarantee_call', 100), /Einbehalt/);
  const c = claim(d, 5000);
  assert.equal(state(d).to_return, false);
  assert.throws(() => move(d, 'guarantee_call', 5001, { claim: c }), /höchstens/);
  assert.throws(() => move(deposit(), 'guarantee_call', 1, { claim: c }), /Art der Kaution/);
  const call = move(d, 'guarantee_call', 5000, { claim: c });
  assert.equal(get('deposit_movement', call).labels.kind, 'Bürgschaft in Anspruch genommen');
  assert.deepEqual([state(d).balance_cents, state(d).reserved_cents, state(d).to_return], [195000, 0, true]);
  assert.equal(get('deposit_claim', c).offset_cents, 5000);
  const both = list('deposits', { view: 'all' });
  const sum = (guarantee) => both.items.filter((x) => (x.kind === 'guarantee') === guarantee).reduce((s, x) => s + x.balance_cents, 0);
  assert.deepEqual([both.summary.balance_cents, both.summary.guarantee_cents], [sum(false), sum(true)]);
  const row = list('agreements', { view: 'all', q: d.agreement }).items[0];
  assert.deepEqual([row.deposit_balance_cents, row.deposit_guarantee_cents], [0, 195000]);
  assert.equal(get('deposit', deposit().number).to_return, null);
});

test('savings book and pledge need no account, but a paper or note', () => {
  const bare = deposit({ kind: 'savings_book', bank_account: null });
  assert.throws(() => move(bare, 'payment', 100), /Beleg oder Notiz/);
  const d = deposit({ kind: 'pledge', bank_account: null, note: 'Sparbuch des Mieters' });
  move(d, 'payment', 100);
  assert.deepEqual(codes(d), []);
  assert.deepEqual(state(d).balances.map((x) => [x.account, x.label]), [[null, 'Ohne Konto']]);
  move(d, 'refund', 100);
  assert.throws(() => move(deposit({ bank_account: null }), 'payment', 100), /Auf-Konto/);
});

test('the deposit leads the account of the agreement; the assignment only fills it in and a difference is a hint', () => {
  const t = tenancy();
  make('account_assignment', { bank_account: other, agreement: t.agreement, purpose: 'deposit' });
  assert.equal(get('agreement', t.agreement).deposit_account.number, other);
  const filled = make('deposit', { agreement: t.agreement, kind: 'cash', target_cents: 100 });
  assert.equal(get('deposit', filled).bank_account, other);
  change('deposit', filled, { bank_account: cash });
  assert.equal(get('agreement', t.agreement).deposit_account.number, cash);
  assert.equal(get('agreement', t.agreement).deposit_account.level, 'deposit');
  assert.ok(codes({ number: filled }).includes('account_differs'));
  assert.ok(dossier('agreement', t.agreement).accounts.some((a) => a.number === cash));
  assert.ok(dossier('bank_account', cash).agreements.some((a) => a.number === t.agreement));
});

test('hints: limit without settled deposits, target missing, refund despite claim, payment overdue', () => {
  const t = tenancy({ end_on: addDays(now, -5) });
  const old = deposit({}, t);
  move(old, 'payment', 210000);
  move(old, 'refund', 210000, { from_account: cash });
  const next = deposit({ target_cents: 1000 }, t);
  assert.ok(!codes(next).includes('over_limit'));
  assert.ok(!codes(old).includes('over_limit'));

  const none = deposit({ target_cents: 0 });
  assert.deepEqual(codes(none), ['target_missing']);
  assert.equal(list('deposits', { view: 'open', q: none.number }).total, 1);

  const d = deposit();
  move(d, 'payment', 1000);
  claim(d, 800);
  move(d, 'refund', 200, { from_account: cash });
  assert.ok(!codes(d).includes('refund_despite_claim'), 'what is not withheld may be paid out');
  move(d, 'refund', 1, { from_account: cash });
  assert.ok(codes(d).includes('refund_despite_claim'));

  const late = deposit({ due_on: addDays(addMonths(now, -1), -1), installments: 3 });
  assert.ok(codes(late).includes('payment_overdue'));
  move(late, 'payment', 140000, { booked_on: now });
  assert.ok(!codes(late).includes('payment_overdue'), 'two of three rates are due');
  assert.ok(!codes(deposit({ due_on: now })).includes('payment_overdue'));
});

test('tenants in every list are those of the day, of an ended tenancy those of its last day', () => {
  const party = (label, more) => ({ role: 'tenant_co', contact_ref: `C00001${label.length % 10}`, contact_label: label, ...more });
  const t = tenancy({ end_on: '2024-12-31' }, [party('Frieda', { valid_to: '2024-06-30' }), party('Max Beispiel', {})]);
  const d = deposit({}, t);
  assert.equal(list('deposits', { q: d.number }).items[0].tenants, 'Max Beispiel');
  assert.equal(list('agreements', { view: 'all', q: t.agreement }).items[0].tenants, 'Max Beispiel');
  assert.equal(list('statements', { year: 2024, q: t.agreement }).items[0].tenants, 'Max Beispiel');
});

test('a tenancy that has not begun says so and adds up its first positions', () => {
  const start = addDays(now, 30);
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, children: { term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: addDays(start, 10) }] } });
  assert.equal(get('agreement', a).status_label, 'Noch nicht begonnen');
  assert.equal(get('agreement', a).total_rent_cents, 50000);
  const row = list('agreements', { view: 'upcoming', q: a }).items[0];
  assert.deepEqual([row.status_label, row.cold_rent_cents, row.total_rent_cents], ['Noch nicht begonnen', 50000, 50000]);
});

test('a deposit with a balance keeps its agreement; all reversed, both can be archived', () => {
  const d = deposit();
  const paid = move(d, 'payment', 100);
  assert.throws(() => archive('agreement', d.agreement), /Erst Kautionsbewegung/);
  reverse(paid, {}, me);
  assert.equal(archive('agreement', d.agreement).archived, true);
});
