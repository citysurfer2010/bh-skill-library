'use strict';
/** Findings of the independent review (22.12.2026) on the settlement, one test each. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { records, utility, closeDb, one, me, flat, save, release, fails, itemOf } = require('./review-helpers');

after(() => closeDb());

test('A3 release recomputes and refuses an outdated draft', () => {
  const f = flat();
  const draft = save(f);
  const item = itemOf(f);
  records.update('cost_item', item.number, { amount_cents: 99900, version: item.version }, me);
  fails(() => release(draft), 409, /Entwurf veraltet, bitte neu speichern/);
  assert.equal(utility.preview(f.agreement, { year: 2025 }).stale, true);
});

test('A3 release is blocked for a partial cost statement and a draft agreement', () => {
  const partial = flat({ status: 'partial' });
  const p = save(partial);
  assert.match(p.blockers.join(' '), /nicht vollständig/);
  fails(() => release(p), 409, /nicht vollständig/);
  const drafted = flat({ draft: true });
  fails(() => release(save(drafted)), 409, /Entwurf/);
});

test('A4 a correction points at the released version, which stays as it is', () => {
  const f = flat();
  const first = release(save(f));
  const before = one('SELECT * FROM utility_statement WHERE number = ?', first.statement.number);
  fails(() => save(f), 409, /freigegeben/);
  const item = itemOf(f);
  records.update('cost_item', item.number, { amount_cents: 40000, version: item.version }, me);
  const second = save(f, { correct: true });
  assert.equal(second.statement.corrects, first.statement.number);
  assert.equal(second.statement.revision, 2);
  const done = release(second);
  assert.equal(done.versions.length, 2);
  assert.equal(done.costs_cents, 40000);
  assert.deepEqual(one('SELECT * FROM utility_statement WHERE number = ?', first.statement.number), before);
});

const heatingItems = [{ cost_type: 'heating', amount_cents: 100000, co2_landlord_cents: 10000 }, { cost_type: 'hot_water', amount_cents: 36500 }, { cost_type: 'water', amount_cents: 73000 }];
const sumOf = (p, kind) => p.lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount_cents, 0);

test('A5 part year: degree days for heating, days for water, CO2 like the heating, method frozen', () => {
  const f = flat({ end: '2025-03-31', items: heatingItems });
  const open = save(f);
  assert.match(open.blockers.join(' '), /Methode/);
  fails(() => release(open), 409, /Methode/);
  const p = utility.saveDraft(f.agreement, { year: 2025, heating_method: 'degree_days', version: open.statement.version }, me);
  assert.equal(p.costs_cents, 45000 + 9000 + 18000);
  assert.equal(p.co2_cents, 4500);
  assert.equal(sumOf(p, 'tax'), 9000);
  const done = release(p);
  assert.equal(done.heating_method, 'degree_days');
  assert.match(done.lines.map((l) => l.way).join(' | '), /× 450,0 \/ 1\.000,0 Gradtagsanteile/);
});

test('A5 degree day table is master data and sums to 1000', () => {
  assert.equal(one('SELECT sum(permille) AS s FROM degree_days').s, 1000);
  assert.equal(one('SELECT permille FROM degree_days WHERE from_month = 6 AND to_month = 8').permille, 40);
});

test('A5 a combined item needs its split, a reading may be stated without CO2', () => {
  const f = flat({ end: '2025-03-31', items: [{ cost_type: 'combined_heating', amount_cents: 136500, co2_landlord_cents: 13650 }] });
  const open = save(f, { heating_method: 'degree_days' });
  assert.match(open.blockers.join(' '), /Aufteilung/);
  const item = itemOf(f);
  records.update('cost_item', item.number, { heating_part_cents: 100000, version: item.version }, me);
  const split = utility.preview(f.agreement, { year: 2025, heating_method: 'degree_days' });
  assert.equal(split.costs_cents, 45000 + 9000);
  assert.equal(split.co2_cents, 4500 + 900);
  const reading = utility.preview(f.agreement, { year: 2025, heating_method: 'reading', heating_override_cents: 27300 });
  // the heating value stands for the heating half only: hot water (90 of 365 days of 365,00 €) stays
  assert.equal(reading.costs_cents, 27300 + 9000);
  assert.equal(reading.co2_cents, 2730 + 900);
  const both = utility.preview(f.agreement, { year: 2025, heating_method: 'reading', heating_override_cents: 27300, hot_water_override_cents: 8000 });
  assert.deepEqual([both.costs_cents, both.co2_cents], [35300, 2730 + 800]);
  assert.equal(utility.preview(f.agreement, { year: 2025, heating_method: 'reading', heating_override_cents: 27300, hot_water_override_cents: 8000, heating_override_co2_deducted: true }).co2_cents, 0);
});

test('A6 property tax per calendar year by day, strict dates, twelve months, no overlap', () => {
  const f = flat({ items: [] });
  const item = records.list('tax_notice', { unit: f.unit }).items[0];
  records.update('tax_notice', item.number, { annual_cents: 36600, version: item.version }, me);
  const p = utility.preview(f.agreement, { period_from: '2024-07-01', period_to: '2025-06-30' });
  assert.deepEqual(p.lines.filter((l) => l.kind === 'tax').map((l) => [l.numerator, l.denominator, l.amount_cents]), [[184, 366, 18400], [181, 365, 18150]]);
  for (const [from, to] of [['2025-02-31', '2025-12-31'], ['2025-13-01', '2025-12-31'], ['2024-01-01', '2025-06-30']]) {
    fails(() => utility.preview(f.agreement, { period_from: from, period_to: to }), 400, /Zeitraum|Datum|Monate/);
  }
  save(f);
  fails(() => utility.saveDraft(f.agreement, { period_from: '2025-07-01', period_to: '2026-06-30' }, me), 409, /überschneidet/);
});
