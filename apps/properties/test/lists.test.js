'use strict';
/** The list of every object with its views and their counters, filtered at the server. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const utility = require('../lib/utility');
const { list } = require('../lib/lists');
const { portfolio } = require('../lib/overview');
const { today, addDays, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const now = today();
const year = Number(now.slice(0, 4)) - 1;
const counts = (out) => Object.fromEntries(out.views.map((v) => [v.key, v.count]));
const numbers = (out) => out.items.map((x) => x.number);
const ids = {};

before(() => {
  ids.property = make('property', { name: 'WEG Musterstraße' });
  ids.building = make('building', { property: ids.property, street: 'Musterstraße', house_no: '3a' });
  make('property_role', { property: ids.property, role: 'manager', contact_ref: 'C000008', contact_label: 'Beispiel Verwaltung' });
  const unit = (unit_no, kind, usage) => make('unit', { building: ids.building, unit_no, kind, usage });
  ids.flat = unit('WE 1', 'flat'); ids.free = unit('WE 2', 'flat'); ids.own = unit('WE 3', 'flat', 'own_use'); ids.space = unit('SP 1', 'parking'); ids.next = unit('WE 4', 'flat'); ids.gone = unit('WE 5', 'flat');
  const tenancy = (unitNo, start_on, more = {}, tenant = 'Erika Mustermann') => make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on, ...more, children: { agreement_unit: [{ unit: unitNo }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: tenant }], term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: start_on }, { kind: 'service_advance', amount_cents: 10000, valid_from: start_on }] } });
  ids.running = tenancy(ids.flat, `${year}-01-01`);
  make('deposit', { agreement: ids.running, kind: 'cash', target_cents: 200000 });
  make('term', { agreement: ids.running, kind: 'cold_rent', amount_cents: 72000, valid_from: `${year}-07-01` });
  ids.upcoming = tenancy(ids.next, addDays(now, 40), {}, 'Max Beispiel');
  ids.ended = tenancy(ids.gone, `${year}-01-01`, { end_on: `${year}-06-30`, terminated_on: `${year}-03-01` }, 'Frieda Früher');
  ids.terminated = tenancy(ids.space, `${year}-01-01`, { end_on: addDays(now, 50), terminated_on: now });
  make('cost_statement', { unit: ids.flat, period_from: `${year}-01-01`, period_to: `${year}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 150000 }, { cost_type: 'heating', amount_cents: 0 }] } });
  make('tax_notice', { unit: ids.flat, annual_cents: 36500, valid_from: '2020-01-01' });

  const contract = (title, body) => make('contract', { building: ids.building, type: 'other', title, ...body });
  ids.soon = contract('Wartung', { notice_months: 1, renewal_months: 12, start_on: addMonths(addDays(now, 81), -12), payment_method: 'direct_debit' });
  ids.check = contract('Strom', { last_check_on: addDays(now, -400), check_interval_months: 12, payment_method: 'standing_order', cost_cents: 5000, interval: 'monthly' });
  ids.old = contract('Alt', { end_on: addDays(now, -1), payment_method: 'transfer', last_check_on: '2000-01-01', check_interval_months: 1 });

  ids.rent = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000' });
  ids.deposit = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Kautionskonto', iban: 'DE02120300000000202051', kind: 'deposit' });
  make('account_assignment', { bank_account: ids.rent, unit: ids.flat, purpose: 'rent' });
  make('account_assignment', { bank_account: ids.rent, building: ids.building, purpose: 'rent' });
});

test('units: views with counters, rows as in the overview', () => {
  const out = list('units', { view: 'parking' });
  assert.deepEqual(counts(out), { all: 6, rented: 2, vacant: 3, own_use: 1, parking: 1, gaps: counts(out).gaps });
  assert.deepEqual(out.items.map((u) => u.unit_no), ['SP 1']);
  assert.equal(list('units', { view: 'gaps' }).total, counts(out).gaps);
  assert.equal(list('units', {}).view, 'all');
  assert.throws(() => list('units', { view: 'nothing' }), /Unbekannte Ansicht/);
  assert.throws(() => list('nothing', {}), /Unbekannte Liste/);
  assert.throws(() => list('units', { sort: 'x' }), /Unbekannte Angabe/);
});

test('agreements: running, upcoming, terminated, fixed term and ended', () => {
  const out = list('agreements', { view: 'all' });
  assert.deepEqual(counts(out), { running: 2, upcoming: 1, terminated: 1, fixed_term: 0, ended: 1, all: 4 });
  assert.deepEqual(numbers(list('agreements', { view: 'terminated' })), [ids.terminated]);
  const row = list('agreements', {}).items.find((x) => x.number === ids.running);
  assert.equal(list('agreements', {}).view, 'running');
  assert.deepEqual([row.tenants, row.units_text, row.status_label, row.cold_rent_cents, row.advance_cents, row.total_rent_cents, row.deposit_target_cents, row.last_rent_change_on],
    ['Erika Mustermann', 'WE 1', 'Aktiv', 72000, 10000, 82000, 200000, `${year}-07-01`]);
  const found = list('agreements', { view: 'all', q: 'frieda', limit: 1 });
  assert.deepEqual([numbers(found), found.shown, counts(found).all], [[ids.ended], '1 von 1', 1]);
  assert.equal(list('agreements', { view: 'all', limit: 2 }).shown, '2 von 4');
});

test('statements: one row per agreement and year, with its state, result and deadline', () => {
  const rows = () => Object.fromEntries(list('statements', { year }).items.map((x) => [x.agreement, x]));
  let out = list('statements', { year });
  assert.equal(out.year, year);
  assert.equal(list('statements', {}).year, year, 'last year by default');
  assert.deepEqual(numbers(out).sort(), [ids.running, ids.ended, ids.terminated].map((a) => `${a}/${year}`).sort(), 'not the one that starts later');
  assert.equal(rows()[ids.running].state, 'ready');
  assert.equal(rows()[ids.running].result_cents, 66500, 'costs plus property tax minus advances');
  assert.equal(rows()[ids.running].deadline, `${year + 1}-12-31`);
  assert.equal(rows()[ids.ended].state, 'missing');
  assert.equal(rows()[ids.ended].result_cents, null);
  assert.match(rows()[ids.ended].reasons.join(' '), /Hausgeldabrechnung/);
  const draft = utility.saveDraft(ids.running, { year }, me);
  assert.equal(rows()[ids.running].state, 'draft');
  assert.equal(rows()[ids.running].statement, draft.statement.number);
  utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true }, me);
  assert.equal(rows()[ids.running].state, 'released');
  assert.equal(rows()[ids.running].state_label, 'Freigegeben');
  out = list('statements', { year, view: 'missing' });
  assert.deepEqual(counts(out), { all: 3, missing: 1, ready: 1, draft: 0, released: 1, done: 0 });
  const done = utility.preview(ids.running, { year });
  utility.cancel(done.statement.number, { version: done.statement.version, reason: 'Test' }, me);
  assert.equal(rows()[ids.running].state, 'ready', 'a storno leaves the year to be billed again');
  assert.throws(() => list('statements', { year: 'x' }), /Jahr/);
  assert.throws(() => list('units', { year }), /Unbekannte Angabe/);
});

test('contracts: running, cancel soon, check due, by payment, ended', () => {
  const out = list('contracts', {});
  assert.equal(out.view, 'running');
  assert.deepEqual(counts(out), { running: 2, cancel_soon: 1, check_due: 1, check_unknown: 0, direct_debit: 1, transfer: 1, ended: 1, all: 3 });
  assert.deepEqual(numbers(list('contracts', { view: 'cancel_soon' })), [ids.soon]);
  assert.deepEqual(numbers(list('contracts', { view: 'check_due' })), [ids.check]);
  const row = list('contracts', { view: 'transfer' }).items[0];
  assert.deepEqual([row.title, row.annual_cents, row.payment_method_label, row.place.number], ['Strom', 60000, 'Dauerauftrag', ids.building]);
});

test('accounts: by purpose and kind, with the number of assigned objects', () => {
  const out = list('accounts', {});
  assert.deepEqual(counts(out), { all: 2, rent: 1, deposit: 1, weg: 0, ended: 0 });
  assert.equal(out.items.find((x) => x.number === ids.rent).object_count, 2);
  assert.deepEqual(numbers(list('accounts', { view: 'deposit' })), [ids.deposit]);
  assert.equal(list('accounts', { q: 'DE89 3704' }).total, 1);
});

test('portfolio: management, rented and vacant per building, cold rent due', () => {
  const b = portfolio().items[0].buildings[0];
  assert.deepEqual([b.units, b.rented, b.vacant, b.own_use], [6, 2, 3, 1]);
  assert.deepEqual(b.managers.map((m) => m.name), ['Beispiel Verwaltung']);
  assert.equal(b.cold_rent_due_cents, 72000 + 70000);
});
