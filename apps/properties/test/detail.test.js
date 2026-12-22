'use strict';
/** One answer per record for head, details and related lists, in both directions, and the routes of the lists. Invented data only. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const { dossier, unitDossier, placeDossier } = require('../lib/dossier');
const db = require('../lib/db');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const nums = (rows) => rows.map((x) => x.number);
const ids = {};
let t;

before(async () => {
  ids.property = make('property', { name: 'WEG Musterstraße' });
  ids.building = make('building', { property: ids.property, street: 'Musterstraße', house_no: '3a' });
  ids.flat = make('unit', { building: ids.building, unit_no: 'WE 1', kind: 'flat' });
  ids.space = make('unit', { building: ids.building, unit_no: 'SP 1', kind: 'parking', belongs_to: ids.flat });
  ids.account = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000' });
  ids.agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2025-01-01', children: { agreement_unit: [{ unit: ids.flat }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Max Beispiel' }],
    term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: '2025-01-01' }] } });
  ids.contract = make('contract', { building: ids.building, type: 'power', title: 'Allgemeinstrom', payment_method: 'direct_debit', pay_account: ids.account });
  ids.charge = make('charge', { unit: ids.flat, kind: 'house_money', amount_cents: 25000, valid_from: '2025-01-01', status: 'resolved', resolved_on: '2023-12-01', document_ref: 'D000001' });
  // how house money is paid stands at its contract, which the first version made
  const house = r.get('charge', ids.charge).contract;
  r.update('contract', house, { pay_account: ids.account, payment_method: 'transfer', version: r.get('contract', house).version }, me);
  ids.tax = make('tax_notice', { unit: ids.flat, annual_cents: 30000, valid_from: '2025-01-01', pay_account: ids.account });
  make('account_assignment', { bank_account: ids.account, building: ids.building, purpose: 'rent' });
  t = await startApp();
});
after(() => t.close());

test('agreement: units, place, tenants, terms, contracts and accounts', () => {
  const d = dossier('agreement', ids.agreement);
  assert.equal(d.record.number, ids.agreement);
  assert.equal(d.record.total_rent_cents, 70000);
  assert.equal(d.record.rent_account.number, ids.account);
  assert.deepEqual([nums(d.units), nums(d.buildings), nums(d.properties)], [[ids.flat], [ids.building], [ids.property]]);
  for (const k of ['agreement_units', 'parties', 'terms', 'contracts', 'accounts', 'events']) assert.ok(d[k].length, k);
  for (const k of ['statements', 'assignments', 'links']) assert.ok(Array.isArray(d[k]), k);
});

test('contract: its place, its account and the agreements it concerns', () => {
  const d = dossier('contract', ids.contract);
  assert.equal(d.record.status_label, 'Laufend');
  assert.equal(d.building.number, ids.building);
  assert.equal(d.property.number, ids.property);
  assert.equal(d.unit, null);
  assert.equal(d.account.number, ids.account);
  assert.deepEqual(nums(d.agreements), [ids.agreement]);
});

test('account: everything that uses it', () => {
  const d = dossier('bank_account', ids.account);
  assert.deepEqual([nums(d.contracts), nums(d.charges), nums(d.tax_notices), nums(d.agreements), nums(d.buildings)],
    [[ids.contract, r.get('charge', ids.charge).contract], [ids.charge], [ids.tax], [ids.agreement], [ids.building]]);
  assert.equal(d.assignments.length, 1);
  assert.throws(() => dossier('cost_item', 'CI-0001'), /Kein Datensatz/);
  assert.throws(() => dossier('contract', 'SC-9999'), /nicht gefunden/);
});

test('property and building know their agreements; the unit knows what belongs to it', () => {
  assert.deepEqual(nums(dossier('property', ids.property).agreements), [ids.agreement]);
  assert.deepEqual(nums(placeDossier(ids.building).agreements), [ids.agreement]);
  assert.deepEqual(nums(unitDossier(ids.flat).parts), [ids.space]);
  assert.equal(unitDossier(ids.space).unit.belongs_to, ids.flat);
  assert.ok(db.one('SELECT 1 AS x').x);
});

test('the routes answer for the signed in admin', async () => {
  const get = async (url) => { const res = await t.call(url, { as: 'a@beispiel.de', role: 'admin' }); return { status: res.status, data: await res.json() }; };
  const list = await get('/api/lists/agreements?view=all&limit=1');
  assert.equal(list.status, 200);
  assert.deepEqual([list.data.list, list.data.view, list.data.total, list.data.views.length], ['agreements', 'all', 1, 6]);
  assert.equal((await get('/api/lists/statements?year=2025')).data.items.length, 1);
  assert.equal((await get('/api/lists/units?view=nope')).status, 400);
  assert.equal((await get('/api/lists/nope')).status, 404);
  assert.equal((await get(`/api/dossiers/bank_account/${ids.account}`)).data.record.number, ids.account);
  assert.equal((await get(`/api/dossiers/contract/${ids.contract}`)).status, 200);
});
