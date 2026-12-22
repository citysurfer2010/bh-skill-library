'use strict';
/** The fields of 26.12.2, their rules and the values that are computed, never stored. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const { today, addDays, addMonths } = require('../lib/dates');
const { overview } = require('../lib/overview');
const utility = require('../lib/utility');
const { schema } = require('../lib/schema-info');

const me = { email: 'erika@beispiel.de' };
const IBAN = 'DE89370400440532013000';
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
const now = today();
const lastYear = Number(now.slice(0, 4)) - 1;
let property; let building; let flat; let space; let cellar; let agreement; let account; let deposits;

before(() => {
  property = make('property', { name: 'WEG Musterstraße' });
  building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
  flat = make('unit', { building, unit_no: 'WE 1', kind: 'flat' });
  space = make('unit', { building, unit_no: 'SP 3', kind: 'parking' });
  cellar = make('unit', { building, unit_no: 'K 2', kind: 'cellar' });
  agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: flat }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }],
    term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: '2024-01-01' }, { kind: 'service_advance', amount_cents: 10000, valid_from: '2024-01-01' },
      { kind: 'cold_rent', amount_cents: 75000, valid_from: '2025-01-01' }, { kind: 'heating_advance', amount_cents: 9000, valid_from: addDays(now, 30) }] } });
  account = make('bank_account', { holder: 'Erika Mustermann', label: 'Mietkonto', iban: IBAN, bank_name: 'Beispielbank', bic: 'mustdeff xxx', kind: 'current', valid_from: '2024-01-01' });
  deposits = make('bank_account', { holder: 'Erika Mustermann', label: 'Kautionskonto', iban: 'DE02120300000000202051', kind: 'deposit', valid_from: '2015-01-01' });
});

test('new fields are stored and read back; the schema names them', () => {
  const a = change('agreement', agreement, { signed_on: '2023-12-01', notice_excluded_until: '2026-12-31', keys_count: 3, minor_repair_cents: 10000, minor_repair_year_pct: 8, special_terms: 'Kein Hund', document_ref: 'D000001' });
  assert.deepEqual([a.keys_count, a.special_terms], [3, 'Kein Hund']);
  const u = change('unit', flat, { floor: '2. OG', bathrooms: 1, balcony: true, land_register_sheet: '4711' });
  assert.deepEqual([u.floor, u.balcony, u.land_register_sheet], ['2. OG', true, '4711']);
  const b = change('building', building, { heating_kind: 'gas', energy_certificate_until: '2030-01-31' });
  assert.equal(b.labels.heating_kind, 'Gas');
  const fields = schema().objects;
  for (const [object, names] of [['charge', ['contract']], ['tax_notice', ['payment_method', 'pay_account', 'reference_no', 'authority_ref', 'authority_label', 'share_note']],
    ['contract', ['customer_no', 'object_no', 'payment_method', 'pay_account', 'document_ref', 'note', 'last_check_on', 'check_interval_months']]]) {
    for (const n of names) assert.ok(fields[object].fields[n], `${object}.${n}`);
  }
});

test('a new authority number drops the stored name', () => {
  const tax = make('tax_notice', { unit: cellar, annual_cents: 100, valid_from: '2020-01-01', valid_to: '2020-12-31', authority_ref: 'C000010', authority_label: 'Finanzamt Beispiel', reference_no: 'KZ 1', pay_account: account, payment_method: 'transfer' });
  assert.equal(change('tax_notice', tax, { authority_ref: 'C000011' }).authority_label, null);
  assert.equal(get('tax_notice', tax).pay_account, account);
  refuses(() => r.archive('bank_account', account, { version: get('bank_account', account).version }, me), /Erst Grundsteuerbescheid/);
});

test('BIC is checked and stored without blanks in capitals', () => {
  assert.equal(get('bank_account', account).bic, 'MUSTDEFFXXX');
  assert.equal(get('bank_account', account).labels.kind, 'Girokonto');
  for (const bic of ['MUSTDE', 'MUSTDEFFXX', '1234DEFF', 'MUST-EFF']) refuses(() => change('bank_account', account, { bic }), /BIC/);
  assert.equal(change('bank_account', account, { bic: 'MUSTDEFF' }).bic, 'MUSTDEFF');
  refuses(() => change('bank_account', account, { valid_to: '2023-12-31' }), /passen nicht zusammen/);
});

test('a unit belongs to another one of the same building, never to itself and never in a chain', () => {
  assert.equal(change('unit', space, { belongs_to: flat }).belongs_to, flat);
  assert.equal(get('unit', space).labels.belongs_to, 'WE 1');
  refuses(() => change('unit', flat, { belongs_to: flat }), /Zugehörigkeit/);
  refuses(() => change('unit', cellar, { belongs_to: space }), /Zugehörigkeit/);
  refuses(() => change('unit', flat, { belongs_to: cellar }), /Zugehörigkeit/);
  const other = make('building', { property, street: 'Beispielweg' });
  refuses(() => make('unit', { building: other, unit_no: 'SP 9', kind: 'parking', belongs_to: flat }), /Zugehörigkeit/);
  refuses(() => change('unit', flat, { building: other }), /Zugehörigkeit/);
  refuses(() => r.archive('unit', flat, { version: get('unit', flat).version }, me), /Erst/);
});

test('agreement: total rent of today (before the start: of the start), fixed term, never stored', () => {
  const a = get('agreement', agreement);
  assert.equal(a.total_rent_cents, 85000, 'the advance that starts later does not count yet');
  assert.equal(a.fixed_term, false);
  const later = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: addDays(now, 60), end_on: addDays(now, 425), children: { term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: addDays(now, 60) }] } });
  assert.equal(get('agreement', later).total_rent_cents, 50000);
  assert.equal(get('agreement', later).fixed_term, true);
  change('agreement', later, { terminated_on: now });
  assert.equal(get('agreement', later).fixed_term, false, 'ended by notice is not a fixed term');
  assert.equal(db.all("SELECT name FROM pragma_table_info('agreement') WHERE name IN ('total_rent_cents', 'fixed_term')").length, 0);
});

test('landlords: owners of the unit before the building before the property, on the day', () => {
  const owner = (body, contact, label) => make('property_role', { role: 'owner', contact_ref: contact, contact_label: label, ...body });
  const names = () => get('agreement', agreement).landlords.map((l) => [l.name, l.level]);
  assert.deepEqual(names(), []);
  owner({ property }, 'C000020', 'Max Beispiel');
  assert.deepEqual(names(), [['Max Beispiel', 'property']]);
  owner({ building }, 'C000021', 'Beispiel GbR');
  assert.deepEqual(names(), [['Beispiel GbR', 'building']]);
  owner({ unit: flat, valid_to: addDays(now, -1), share_pct: 100 }, 'C000022', 'Früher Eigentümer');
  assert.deepEqual(names(), [['Beispiel GbR', 'building']], 'ended ownership does not count');
  owner({ unit: flat, valid_from: now, share_pct: 100 }, 'C000023', 'Erika Mustermann');
  assert.deepEqual(names(), [['Erika Mustermann', 'unit']]);
});

test('rent and deposit account: agreement before unit before building before property', () => {
  const a = () => get('agreement', agreement);
  assert.deepEqual([a().rent_account, a().deposit_account], [null, null]);
  make('account_assignment', { bank_account: account, property, purpose: 'rent' });
  assert.equal(a().rent_account.number, account);
  assert.equal(a().rent_account.level, 'property');
  make('account_assignment', { bank_account: deposits, unit: flat, purpose: 'rent' });
  assert.equal(a().rent_account.number, deposits);
  make('account_assignment', { bank_account: account, agreement, purpose: 'rent' });
  assert.deepEqual([a().rent_account.number, a().rent_account.level], [account, 'agreement']);
  make('account_assignment', { bank_account: deposits, agreement, purpose: 'deposit' });
  assert.equal(a().deposit_account.iban_short, 'DE02 … 2051');
});

test('contract: status, next check and yearly amount are computed', () => {
  const c = (body) => get('contract', make('contract', { building, type: 'other', title: 'Wartung', ...body }));
  assert.equal(c({}).status_label, 'Laufend');
  assert.equal(c({ start_on: addDays(now, 1) }).status_label, 'Künftig');
  assert.equal(c({ end_on: now }).status_label, 'Laufend');
  assert.equal(c({ end_on: now, terminated_on: now }).status_label, 'Gekündigt');
  assert.equal(c({ end_on: addDays(now, -1) }).status_label, 'Beendet');
  assert.equal(c({ last_check_on: '2025-01-31', check_interval_months: 1 }).next_check_on, '2025-02-28');
  // without a last maintenance the next one is unknown, never counted from the start of the contract
  const unknown = c({ start_on: '2025-03-01', check_interval_months: 12 });
  assert.deepEqual([unknown.next_check_on, unknown.next_check_label], [null, 'Unbekannt']);
  assert.equal(c({ check_interval_months: 12, next_check_manual_on: '2027-01-15' }).next_check_on, '2027-01-15');
  assert.equal(c({ type: 'lift' }).check_interval_months, 24);
  for (const [interval, factor] of [['monthly', 12], ['quarterly', 4], ['half_year', 2], ['yearly', 1]]) assert.equal(c({ cost_cents: 1000, interval }).annual_cents, 1000 * factor, interval);
  assert.equal(c({ cost_cents: 1000, interval: 'once' }).annual_cents, null);
  assert.equal(c({ cost_cents: 1000 }).annual_cents, null);
});

test('property tax is only missed for flats and commercial units, others once they had a notice', () => {
  const missing = (unit_no) => overview({ q: unit_no }).items[0].gaps.some((g) => g === `Grundsteuer ${lastYear} fehlt`);
  assert.equal(missing('WE 1'), true);
  assert.equal(missing('SP 3'), false);
  assert.equal(missing('K 2'), true, 'a notice was kept for this cellar before');
});

test('preview notices have a severity; advances by contract are only information', () => {
  change('unit', space, { belongs_to: null });
  make('agreement_unit', { agreement, unit: space });
  const p = utility.preview(agreement, { year: lastYear });
  const severity = (pattern) => p.notices.filter((n) => pattern.test(n.text)).map((n) => n.severity);
  assert.deepEqual(severity(/nach Soll/), ['info']);
  assert.deepEqual(severity(/WE 1: .*Grundsteuerbescheid/), ['warning']);
  assert.deepEqual(severity(/SP 3: .*Grundsteuerbescheid/), [], 'no notice ever for this parking space');
  assert.equal(p.notices.filter((n) => n.severity === 'blocking').length, p.blockers.length);
  assert.equal(p.notices.length, p.warnings.length + p.blockers.length);
  assert.ok(addMonths(now, 1));
});
