'use strict';
/** Unit, building, roles and links: the fields taken from the model tenancy, and what was removed. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const { overview } = require('../lib/overview');
const { unitDossier, placeDossier } = require('../lib/dossier');
const { schema } = require('../lib/schema-info');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
let property; let building; let n = 0;

before(() => {
  property = make('property', { name: 'WEG Musterstraße' });
  building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
});

const unit = (more = {}) => { n += 1; return make('unit', { building, unit_no: `E ${n}`, kind: 'flat', ...more }); };
const gaps = (number) => overview({ q: number, limit: 100 }).items.find((x) => x.number === number).gaps;

test('usage is only own use or empty; rented is always computed', () => {
  const u = unit();
  assert.deepEqual([get('unit', u).usage, get('unit', u).usage_now], [null, 'vacant']);
  refuses(() => change('unit', u, { usage: 'rented' }), /unbekannter Wert/);
  assert.equal(change('unit', u, { usage: 'own_use' }).usage_now, 'own_use');
  make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: u }] } });
  assert.equal(get('unit', u).usage_now, 'rented');
});

test('legal form of a parking space or cellar decides whether own papers are expected', () => {
  const year = new Date().getFullYear() - 1;
  const space = (legal_form) => unit({ kind: 'parking', legal_form });
  assert.deepEqual(gaps(space('part_ownership')), [`Grundsteuer ${year} fehlt`]);
  assert.deepEqual(gaps(space('special_use')), []);
  assert.deepEqual(gaps(space('none')), []);
  const let_ = space('part_ownership');
  make('agreement', { utility_arrangement: 'flat_rate', heating_arrangement: 'flat_rate', start_on: '2024-01-01', children: { agreement_unit: [{ unit: let_ }], term: [{ kind: 'parking', amount_cents: 5000, valid_from: '2024-01-01' }] } });
  assert.deepEqual(gaps(let_), [`Grundsteuer ${year} fehlt`, `Hausgeldabrechnung ${year} fehlt`]);
  const special = space('special_use');
  make('tax_notice', { unit: special, annual_cents: 100, valid_from: '2000-01-01', valid_to: '2000-12-31' });
  assert.deepEqual(gaps(special), [], 'a paper kept once does not make one expected');
  refuses(() => unit({ legal_form: 'part_ownership' }), /Rechtsform/);
});

test('further fields of unit, agreement, building and role', () => {
  const u = change('unit', unit(), { fitted_kitchen: false, cellar_no: 'K 4', note: 'Notiz', land_register_court: 'Amtsgericht Musterstadt', land_register_district: 'Mitte', land_register_sheet: '4711' });
  assert.deepEqual([u.fitted_kitchen, u.land_register_sheet, u.land_register], [false, '4711', undefined]);
  assert.match(schema('unit').objects.unit.fields.purchase_date.label, /Nutzen/);
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', handed_over_on: '2023-12-28', returned_on: '2025-07-02', keys_returned: 3 });
  assert.deepEqual([get('agreement', a).returned_on, get('agreement', a).end_on], ['2025-07-02', null], 'the return is not the end of the contract');
  const b = change('building', building, { energy_certificate_type: 'demand', energy_class: 'c', energy_value: 92.5, listed: true, heating_scope: 'floor', note: 'x' });
  assert.deepEqual([b.labels.energy_certificate_type, b.labels.energy_class, b.listed, b.labels.heating_scope, b.drive_url], ['Bedarfsausweis', 'C', true, 'Etage', undefined]);
  const role = make('property_role', { building, role: 'advisory_board', contact_ref: 'C000009', note: 'Vorsitz' });
  assert.equal(get('property_role', role).labels.role, 'Beirat');
  refuses(() => make('property_role', { building, role: 'supplier', contact_ref: 'C000009' }), /unbekannter Wert/);
});

test('links hang on a building too; contacts are not linked but entered as roles', () => {
  const link = make('link', { building, kind: 'drive_file', ref: 'https://beispiel.de/ordner' });
  refuses(() => make('link', { building, kind: 'contact', ref: 'C000001' }), /unbekannter Wert/);
  refuses(() => make('link', { building, property, kind: 'url', ref: 'x' }), /genau eine/);
  const u = unit();
  assert.ok(unitDossier(u).links.some((x) => x.number === link));
  assert.ok(placeDossier(building).links.some((x) => x.number === link));
  assert.ok(placeDossier(property).links.some((x) => x.number === link));
});
