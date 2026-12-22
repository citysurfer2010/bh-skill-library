'use strict';
/** Interim reading: separate values for heating, hot and cold water; each replaces exactly its own cost, nothing counts twice. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculate } = require('../lib/utility-calc');

const DEGREE_DAYS = [[1, 1, 170], [2, 2, 150], [3, 3, 130], [4, 4, 80], [5, 5, 40], [6, 8, 40], [9, 9, 30], [10, 10, 80], [11, 11, 120], [12, 12, 160]]
  .map(([from_month, to_month, permille]) => ({ from_month, to_month, permille }));
const item = (cost_type, label, amount_cents, more = {}) => ({ unit: 1, cost_type, label, allocatable: 1, heating: ['heating', 'hot_water', 'combined_heating'].includes(cost_type) ? 1 : 0, amount_cents, ...more });
const ITEMS = [item('heating', 'Heizung', 100000), item('hot_water', 'Warmwasser', 40000), item('water', 'Wasser', 36500, { allocation_key: 'consumption' }),
  item('sewage', 'Entwässerung', 18250, { allocation_key: 'consumption' }), item('caretaker', 'Hauswart', 36500)];
/** Half a year of a tenancy. */
const run = (more = {}, items = ITEMS) => calculate({ period: { from: '2025-01-01', to: '2025-12-31' }, agreement: { from: '2025-01-01', to: '2025-06-30' },
  units: [{ unit: 1, label: 'WE 1' }], statements: [{ unit: 1, status: 'complete' }], items, notices: [], terms: [], degree_days: DEGREE_DAYS, ...more });
const amounts = (r) => Object.fromEntries(r.lines.map((l) => [l.label, l.amount_cents]));

test('each value replaces exactly its own cost, the rest goes by days', () => {
  const r = run({ heating_method: 'reading', heating_override: 61000, hot_water_override: 21000, cold_water_override: 30000 });
  assert.deepEqual(amounts(r), { 'WE 1: Hauswart': 18100, 'Heizkosten laut Zwischenablesung': 61000, 'Warmwasser laut Zwischenablesung': 21000, 'Kaltwasser laut Zwischenablesung': 30000 });
  assert.deepEqual([r.blockers, r.costs_cents], [[], 130100]);
});

test('cold water has its own value, whatever the heating method; water and drainage are its cost', () => {
  const r = run({ heating_method: 'days', cold_water_override: 25000 });
  assert.equal(amounts(r)['Kaltwasser laut Zwischenablesung'], 25000);
  assert.ok(!Object.keys(amounts(r)).some((k) => /Wasser$|Entwässerung/.test(k) && !/Warmwasser/.test(k)));
});

test('a value alone leaves the other costs in place and says that they are estimates', () => {
  const r = run({ heating_method: 'reading', heating_override: 61000 });
  assert.equal(amounts(r)['WE 1: Warmwasser'], 19836);
  assert.match(r.warnings.join(' '), /Warmwasser.*geschätzt/);
});

test('estimates by days or degree days are marked', () => {
  const days = run({ heating_method: 'days' });
  assert.match(days.lines.find((l) => l.label === 'WE 1: Heizung').way, /Schätzung/);
  assert.ok(!/Schätzung/.test(days.lines.find((l) => l.label === 'WE 1: Hauswart').way), 'other costs go by days, that is no estimate');
  const degree = run({ heating_method: 'degree_days' });
  assert.match(degree.lines.find((l) => l.label === 'WE 1: Heizung').way, /Schätzung/);
  assert.match(degree.warnings.join(' '), /Schätzung/);
});

test('part year with water by consumption and no reading value: hint; with the value or a whole year none', () => {
  const has = (r) => r.warnings.some((w) => /nach Verbrauch/.test(w));
  assert.equal(has(run({ heating_method: 'days' })), true);
  assert.equal(has(run({ heating_method: 'days', cold_water_override: 1 })), false);
  assert.equal(has(run({ agreement: { from: '2025-01-01' } })), false);
});

test('a combined item: without a split the heating value stands for all of it, two values replace it, hot water alone needs the split', () => {
  const combined = [item('combined_heating', 'Heizung und Warmwasser', 120000, { co2_landlord_cents: 6000 })];
  const whole = run({ heating_method: 'reading', heating_override: 60000 }, combined);
  assert.deepEqual([whole.costs_cents, whole.co2_cents, whole.blockers], [60000, 3000, []]);
  const both = run({ heating_method: 'reading', heating_override: 40000, hot_water_override: 20000 }, combined);
  assert.deepEqual([both.costs_cents, both.co2_cents, both.blockers], [60000, 3000, []]);
  assert.match(run({ heating_method: 'reading', hot_water_override: 20000 }, combined).blockers.join(' '), /Aufteilung/);
  const split = [item('combined_heating', 'Heizung und Warmwasser', 120000, { heating_part_cents: 90000 })];
  const only = run({ heating_method: 'reading', heating_override: 45000 }, split);
  assert.equal(only.costs_cents, 45000 + 14877, 'the hot water part of 300,00 € by days');
  assert.deepEqual(run({ heating_method: 'reading', hot_water_override: 10000 }, split).costs_cents, 10000 + 44630);
});

test('a value above the costs it replaces is refused', () => {
  for (const over of [{ heating_method: 'reading', heating_override: 100001 }, { heating_method: 'reading', hot_water_override: 40001, heating_override: 1 }, { cold_water_override: 54751 }]) {
    assert.equal(run(over).invalid.length, 1, JSON.stringify(over));
  }
});

test('the values are saved with the statement and recomputed at the release', () => {
  process.env.DATA_DIR = require('./helpers').tmpDir();
  const { flat, save, release } = require('./review-helpers');
  const f = flat({ end: '2025-06-30', items: [{ cost_type: 'heating', amount_cents: 100000 }, { cost_type: 'water', amount_cents: 36500, allocation_key: 'consumption' }] });
  const draft = save(f, { heating_method: 'reading', heating_override_cents: 61000, cold_water_override_cents: 20000 });
  assert.deepEqual([draft.costs_cents, draft.statement.heating_override_cents, draft.statement.cold_water_override_cents], [81000, 61000, 20000]);
  const done = release(draft);
  assert.deepEqual([done.released, done.costs_cents], [true, 81000]);
});
