'use strict';
/** Rent of a tenancy: how costs are settled, adjustments and the next possible increase, parking per unit, rent reduction. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const { list } = require('../lib/lists');
const { today, addDays, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
const now = today();
let building; let n = 0;

before(() => {
  building = make('building', { property: make('property', { name: 'WEG Musterstraße' }), street: 'Musterstraße', house_no: '3a' });
});

const unit = (kind = 'flat') => { n += 1; return make('unit', { building, unit_no: `${kind} ${n}`, kind }); };
const rent = (amount_cents, valid_from, more = {}) => ({ kind: 'cold_rent', amount_cents, valid_from, ...more });
function tenancy(more = {}, terms = [rent(70000, '2023-01-01', { reason: 'initial' })]) {
  const flat = unit();
  return make('agreement', { start_on: '2023-01-01', utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', ...more, children: { agreement_unit: [{ unit: flat }], term: terms } });
}

test('how costs are settled is mandatory; only prepayments give a row and a deadline', () => {
  refuses(() => make('agreement', { start_on: '2024-01-01' }), /Betriebskosten: fehlt/);
  const rows = (a) => list('statements', { year: 2024, q: a }).items.length;
  assert.deepEqual(['prepayment', 'flat_rate', 'inclusive'].map((k) => rows(tenancy({ utility_arrangement: k, heating_arrangement: k }))), [1, 0, 0]);
});

test('positions that contradict the arrangement are pointed out', () => {
  const codes = (a) => get('agreement', a).notices.map((x) => x.code);
  const advance = { kind: 'service_advance', amount_cents: 10000, valid_from: '2023-01-01' };
  const flatFee = { kind: 'flat_fee', amount_cents: 10000, valid_from: '2023-01-01' };
  assert.deepEqual(codes(tenancy({}, [advance])), []);
  assert.deepEqual(codes(tenancy({ utility_arrangement: 'flat_rate', heating_arrangement: 'flat_rate' }, [flatFee])), []);
  assert.deepEqual(codes(tenancy({ utility_arrangement: 'flat_rate', heating_arrangement: 'flat_rate' }, [advance])), ['arrangement_positions']);
  assert.deepEqual(codes(tenancy({ utility_arrangement: 'inclusive', heating_arrangement: 'inclusive' }, [flatFee])), ['arrangement_positions']);
  assert.deepEqual(codes(tenancy({}, [flatFee])), ['arrangement_positions']);
});

test('notice received, by whom, and the persons of the household', () => {
  const a = tenancy({ terminated_on: now, terminated_by: 'tenant', household_size: 3 });
  const read = get('agreement', a);
  assert.deepEqual([read.labels.terminated_by, read.household_size], ['Mieter', 3]);
  refuses(() => change('agreement', a, { terminated_by: 'other' }), /unbekannter Wert/);
  refuses(() => change('agreement', a, { household_size: 0 }), /Bereich/);
  assert.equal(r.get('agreement', a).labels.utility_arrangement, 'Vorauszahlung mit Abrechnung');
});

test('next possible increase: 15 months after the last adjustment or the start, modernisation does not count', () => {
  const next = (a) => get('agreement', a).next_increase_on;
  assert.equal(next(tenancy()), '2024-04-01');
  assert.equal(next(tenancy({}, [rent(70000, '2023-01-01', { reason: 'initial' }), rent(75000, '2024-06-01', { reason: 'comparable' })])), '2025-09-01');
  assert.equal(next(tenancy({}, [rent(70000, '2023-01-01'), rent(75000, '2024-06-01', { reason: 'modernization' })])), '2024-04-01');
  assert.equal(next(tenancy({ rent_adjustment: 'index' }, [rent(70000, '2023-01-01'), rent(72000, '2025-03-01', { reason: 'index' })])), '2026-03-01');
  const stepAt = addMonths(`${now.slice(0, 7)}-01`, 3);
  assert.equal(next(tenancy({ rent_adjustment: 'stepped' }, [rent(70000, '2023-01-01'), rent(72000, stepAt, { reason: 'step' })])), stepAt);
  assert.equal(next(tenancy({ rent_adjustment: 'stepped' })), null, 'no further step');
  assert.equal(next(tenancy({ end_on: addDays(now, -1) })), null);
});

test('two parking spaces at the same time, each with its own position; one position never twice', () => {
  const flat = unit(); const first = unit('parking'); const second = unit('parking');
  const parking = (u, amount_cents) => ({ kind: 'parking', unit: u, amount_cents, valid_from: '2023-01-01' });
  const a = make('agreement', { start_on: '2023-01-01', utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', children: { agreement_unit: [{ unit: flat }, { unit: first }, { unit: second }],
    term: [rent(70000, '2023-01-01'), parking(first, 5000), parking(second, 4000)] } });
  assert.equal(get('agreement', a).total_rent_cents, 79000);
  refuses(() => db().run("UPDATE term SET unit = (SELECT id FROM unit WHERE number = ?) WHERE agreement = (SELECT id FROM agreement WHERE number = ?) AND amount_cents = 4000", first, a), /OVERLAP/);
  refuses(() => make('term', { agreement: a, ...parking(unit('parking'), 100) }), /nicht zum Mietverhältnis/);
  const raised = make('term', { agreement: a, ...parking(second, 4500), valid_from: '2024-01-01' });
  assert.equal(get('term', raised).unit, second);
  assert.equal(get('agreement', a).total_rent_cents, 79500, 'the successor ends only the position of its own unit');
});
const db = () => require('../lib/db');

test('a rent reduction is entered as a positive amount and lowers the total rent; note and paper per position', () => {
  const a = tenancy({}, [rent(70000, '2023-01-01', { note: 'laut Vertrag', document_ref: 'D000001' }), { kind: 'reduction', amount_cents: 7000, valid_from: '2023-02-01' }]);
  const read = get('agreement', a);
  assert.equal(read.total_rent_cents, 63000);
  assert.equal(list('agreements', { view: 'all', q: a }).items[0].total_rent_cents, 63000);
  refuses(() => make('term', { agreement: a, kind: 'reduction', amount_cents: -1, valid_from: '2024-01-01' }), /Bereich/);
});
