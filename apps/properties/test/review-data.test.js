'use strict';
/** Findings of the independent review (22.12.2026) on master data and input, one test each. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { records, utility, overview, external, closeDb, me, make, flat, save, release, fails } = require('./review-helpers');

after(() => closeDb());

test('A7 an archived entry frees its number, a finance key stays taken', () => {
  const f = flat();
  const spare = make('unit', { building: f.building, unit_no: 'WE 9', kind: 'flat', finance_unit_key: 'haus|we9' });
  records.archive('unit', spare.number, { version: spare.version }, me);
  assert.equal(make('unit', { building: f.building, unit_no: 'WE 9', kind: 'flat' }).unit_no, 'WE 9');
  fails(() => make('unit', { building: f.building, unit_no: 'WE 10', kind: 'flat', finance_unit_key: 'haus|we9' }), 409, /gibt es schon/);
});

test('A8 a new contact number drops the old name', () => {
  const f = flat();
  const party = records.list('agreement_party', { agreement: f.agreement }).items[0];
  const out = records.update('agreement_party', party.number, { contact_ref: 'C000002', version: party.version }, me);
  assert.equal(out.contact_label, null);
});

test('B2 advances as agreed need a confirmation', () => {
  const p = save(flat());
  assert.match(p.warnings.join(' '), /Vorauszahlung nach Soll/);
  fails(() => release(p, { confirm_scheduled_prepayments: false }), 409, /Vorauszahlung nach Soll/);
});

test('B3 gaps in the terms are reported, archiving a successor reopens its predecessor', () => {
  const f = flat();
  const [first] = records.list('term', { agreement: f.agreement, kind: 'service_advance' }).items;
  const next = make('term', { agreement: f.agreement, kind: 'service_advance', amount_cents: 12000, valid_from: '2025-07-01' });
  assert.equal(records.get('term', first.number).valid_to, '2025-06-30');
  records.archive('term', next.number, { version: next.version }, me);
  assert.equal(records.get('term', first.number).valid_to, null);
  records.restore('term', next.number, { version: records.get('term', next.number).version }, me);
  assert.equal(records.get('term', first.number).valid_to, '2025-06-30');
  const current = records.get('term', next.number);
  records.update('term', next.number, { valid_from: '2025-09-01', version: current.version }, me);
  assert.match(utility.preview(f.agreement, { year: 2025 }).warnings.join(' '), /Lücke bei Betriebskosten-Vorauszahlung: 01\.07\.2025 bis 31\.08\.2025/);
});

test('B4 the same cost type from two sources is warned about', () => {
  const f = flat();
  make('cost_statement', { unit: f.unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'own', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 100 }] } });
  assert.match(utility.preview(f.agreement, { year: 2025 }).warnings.join(' '), /zwei Quellen/);
});

test('B5 a finance flat is connected with a unit that exists', async () => {
  const f = flat();
  const apps = require('../lib/apps');
  const real = apps.get;
  apps.get = async () => ({ items: [{ unit_key: 'haus|we1', label: 'Musterstraße, WE 1' }] });
  try {
    const out = await external.takeOver({ kind: 'unit', ref: 'haus|we1', unit: f.unit }, me);
    assert.equal(out.number, f.unit);
    assert.equal(out.finance_unit_key, 'haus|we1');
  } finally { apps.get = real; }
});

test('B6 the usage follows the running agreement', () => {
  const f = flat();
  const u = records.get('unit', f.unit);
  records.update('unit', f.unit, { usage: 'own_use', version: u.version }, me);
  assert.equal(overview.overview({ q: u.number }).items[0].usage, 'rented');
});

test('B7 a new account is assigned in the same step', () => {
  const f = flat();
  const account = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000', children: { account_assignment: [{ unit: f.unit, purpose: 'rent' }] } });
  assert.equal(records.list('account_assignment', { bank_account: account.number }).total, 1);
});

test('B8 saving, archiving and restoring need the version', () => {
  const f = flat();
  save(f);
  fails(() => save(f), 409, /version|geändert/i);
  const term = records.list('term', { agreement: f.agreement }).items[0];
  fails(() => records.archive('term', term.number, {}, me), 400, /version/);
  records.archive('term', term.number, { version: term.version }, me);
  fails(() => records.restore('term', term.number, {}, me), 400, /version/);
});

test('C name and address are part of the released state', () => {
  const f = flat();
  const done = release(save(f));
  const party = records.list('agreement_party', { agreement: f.agreement }).items[0];
  records.update('agreement_party', party.number, { contact_label: 'Neu Beispiel', version: party.version }, me);
  const again = utility.preview(f.agreement, { year: 2025 });
  assert.equal(again.tenant_names, 'Erika Mustermann');
  assert.match(done.address, /^Musterstraße \d+, WE 1, 10115 Berlin$/);
  assert.equal(again.address, done.address);
});

test('C owner shares at most 100 percent', () => {
  const f = flat();
  const own = (contact_ref, share_pct, more = {}) => make('property_role', { unit: f.unit, role: 'owner', contact_ref, share_pct, ...more });
  own('C000001', 60, { valid_to: '2024-12-31' });
  own('C000002', 60, { valid_from: '2025-01-01' });
  own('C000003', 40);
  fails(() => own('C000004', 1), 400, /100 %/);
});

test('C no term before the start of the agreement', () => {
  const f = flat({ start: '2024-03-01' });
  fails(() => make('term', { agreement: f.agreement, kind: 'other', amount_cents: 1, valid_from: '2024-02-01' }), 400, /vor Vertragsbeginn/);
  const a = records.get('agreement', f.agreement);
  fails(() => records.update('agreement', f.agreement, { start_on: '2024-04-01', version: a.version }, me), 400, /vor Vertragsbeginn/);
});

test('C unknown input is refused, not ignored', () => {
  const f = flat();
  const u = records.get('unit', f.unit);
  fails(() => records.update('unit', f.unit, { children: {}, version: u.version }, me), 400, /Unbekannt/);
  fails(() => records.list('unit', { colour: 'red' }), 400, /Unbekannt/);
  fails(() => utility.preview(f.agreement, { year: 2025, children: {} }), 400, /Unbekannt/);
  fails(() => save(f, { colour: 'red' }), 400, /Unbekannt/);
  fails(() => overview.overview({ colour: 'red' }), 400, /Unbekannt/);
});
