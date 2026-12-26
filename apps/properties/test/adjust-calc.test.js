'use strict';
/** Calculators of the rent adjustments: pure, without a database. Edge cases of periods, cap, rent table, index and rounding. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cal = require('../lib/adjust-calendar');
const rules = require('../lib/adjust-rules');
const { RULES } = require('./adjust-places');
const { comparable } = require('../lib/adjust-calc-comparable');
const { index } = require('../lib/adjust-calc-index');
const { staffel, modernization } = require('../lib/adjust-calc-other');
const { advance } = require('../lib/adjust-calc-advance');

const term = (amount_cents, valid_from, valid_to = null, reason = 'initial') => ({ amount_cents, valid_from, valid_to, reason });
const ref = (per_sqm_cents) => ({ per_sqm_cents, field: 'Feld A1', source: 'Mietspiegel, Seite 3', as_of: '2026-01-01' });
const flat = (more = {}) => {
  const out = { today: '2026-12-26', place: 'Beispielort', start_on: '2020-01-01', terms: [term(70000, '2020-01-01')], area_sqm: 100, reference: ref(2000), rules: RULES, ...more };
  // the value is from the table that is valid for the place
  if (out.reference) out.reference = { ...out.reference, edition: rules.ruleFor('rent_table', out.place, out.today, out.rules)?.value };
  return out;
};

test('Zeiträume nach §§ 187, 188 BGB, auch um den 29.02.', () => {
  assert.equal(cal.after('2026-01-01', 15), '2027-04-01');
  assert.equal(cal.after('2026-01-01', 12), '2027-01-01');
  assert.equal(cal.after('2028-02-29', 12), '2029-03-01');
  assert.equal(cal.after('2027-02-28', 12), '2028-02-28');
  assert.equal(cal.after('2027-11-30', 3), '2028-03-01');
  assert.equal(cal.monthStart('2026-12-31', 3), '2027-03-01');
  assert.equal(cal.monthEnd('2028-01-15', 1), '2028-02-29');
  assert.equal(cal.floorShare(10001, 115, 100), 11501);
  assert.equal(cal.floorShare(-100, 1, 3), -34);
});

test('genau 15 Monate: Wirkung am ersten Tag danach, das Schreiben frühestens nach einem Jahr', () => {
  const out = comparable(flat({ today: '2026-06-01', terms: [term(60000, '2020-01-01', '2025-12-31'), term(70000, '2026-01-01')] }));
  assert.equal(out.send_from, '2027-01-01');
  assert.equal(out.effective_on, '2027-04-01');
});

test('Modernisierung zählt nicht für die Fristen und nicht in die Kappung', () => {
  const terms = [term(60000, '2020-01-01', '2026-10-31'), term(66000, '2026-11-01', null, 'modernization')];
  const out = comparable(flat({ terms }));
  assert.equal(out.send_from, '2026-12-26');
  assert.equal(out.new_cents, 75000, '60000 + 15 % + 6000');
});

test('Kappung 15 und 20 %, Rundung ab, Mietspiegel darunter und darüber', () => {
  assert.equal(comparable(flat()).new_cents, 80500);
  assert.equal(comparable(flat({ place: 'Musterstadt' })).new_cents, 84000);
  assert.equal(comparable(flat({ terms: [term(70003, '2020-01-01')] })).new_cents, 80503);
  assert.equal(comparable(flat({ reference: ref(750) })).new_cents, 75000);
  assert.equal(comparable(flat({ reference: ref(999), area_sqm: 70.55 })).new_cents, 70479);
  const above = comparable(flat({ reference: ref(600) }));
  assert.equal(above.possible, false);
  assert.match(above.blockers[0], /über dem Mietspiegelwert/);
  assert.match(comparable(flat({ place: 'Musterstadt' })).notes.join(' '), /[Bb]itte prüfen/);
});

test('genau drei Jahre: die Erhöhung an dem Tag gehört schon zur Ausgangsmiete', () => {
  // received in January 2027: effect 01.04.2027, compared with the rent of 01.04.2024
  const on = (from) => comparable(flat({ today: '2027-01-01', terms: [term(60000, '2020-01-01', cal.monthEnd(from, -1)), term(70000, from)] }));
  assert.equal(on('2024-04-01').base.cents, 70000);
  assert.equal(on('2024-05-01').base.cents, 60000);
  assert.equal(on('2024-05-01').blockers[0], 'Die Kappungsgrenze ist ausgeschöpft.');
});

test('jüngeres Mietverhältnis: Vergleich mit dem Beginn; fehlende Historie oder fehlende Angaben: kein Betrag', () => {
  assert.equal(comparable(flat({ start_on: '2025-01-01', terms: [term(70000, '2025-01-01')] })).base.day, '2025-01-01');
  const gap = comparable(flat({ terms: [term(70000, '2025-01-01')] }));
  assert.equal(gap.new_cents, null);
  assert.match(gap.blockers.join(' '), /Miethistorie fehlt/);
  assert.match(comparable(flat({ reference: null })).blockers.join(' '), /ohne Wert kein Betrag/);
  assert.match(comparable(flat({ area_sqm: null })).blockers.join(' '), /Wohnfläche/);
});

test('abgelaufene oder fehlende Regel sperrt; Reformregeln ohne „gilt ab“ sind nicht aktiv', () => {
  assert.deepEqual(comparable(flat({ place: 'Beispielort Süd', today: '2027-07-01' })).blockers, ['Regeln für Beispielort Süd fehlen']);
  assert.deepEqual(comparable(flat({ place: 'Nirgendwo' })).blockers, ['Regeln für Nirgendwo fehlen']);
  assert.equal(rules.ruleFor('index_half', 'Beispielort', '2027-01-01'), null);
  assert.ok(rules.ruleFor('index_half', 'Beispielort', '2027-01-01', [{ ...rules.RULES.find((r) => r.key === 'index_half'), from: '2027-01-01' }]));
});

const vpi = (month, value_milli, base_year = 2020) => ({ month, value_milli, base_year, source: 'Destatis 61111-0002', as_of: '2026-12-01' });
const indexed = (next, more = {}) => index({ today: '2026-12-26', place: 'Beispielort', rules: RULES, start_on: '2024-01-01', terms: [term(100000, '2024-01-01')], base_month: '2023-12', values: [vpi('2023-12', 117400), next], ...more });

test('Index: Rechenweg, ab übernächstem Monat, ab auf Cent; gesunken oder fehlend: kein Vorschlag', () => {
  const out = indexed(vpi('2026-11', 122300));
  assert.equal(out.new_cents, 104173);
  assert.equal(out.effective_on, '2027-02-01');
  assert.match(out.lines.join(' '), /122,3 \/ 117,4/);
  const down = indexed(vpi('2026-11', 110000));
  assert.equal(down.new_cents, null);
  assert.match(down.blockers[0], /gesunken/);
  assert.match(indexed(vpi('2026-11', 122300), { base_month: '2022-01' }).blockers[0], /VPI-Wert für 01\/2022/);
  assert.match(indexed(vpi('2026-11', 122300, 2025)).blockers[0], /Basisjahre/);
  assert.match(indexed(vpi('2026-11', 122300), { base_month: null }).blockers[0], /Basismonat/);
  assert.equal(indexed(vpi('2026-11', 122300), { terms: [term(100000, '2026-06-01')] }).send_from, '2027-04-01');
});

test('Staffel: nur Anzeige; Warnung bei weniger als einem Jahr und bei Mietpreisbremse', () => {
  const out = staffel({ today: '2026-12-26', place: 'Beispielort', rules: RULES, terms: [term(70000, '2026-07-01', '2027-02-28'), term(73000, '2027-03-01', null, 'step')] });
  assert.equal(out.possible, false);
  assert.equal(out.effective_on, '2027-03-01');
  assert.match(out.notes.join(' '), /weniger als ein Jahr/);
  assert.match(out.notes.join(' '), /Mietpreisbremse/);
  assert.match(staffel({ today: '2026-12-26', place: 'Beispielort', rules: RULES, terms: [term(70000, '2024-01-01')] }).blockers[0], /Keine weitere Staffel/);
});

test('Modernisierung: 8 %, Grenze je m² mit dem schon Genutzten', () => {
  const input = { today: '2026-12-26', terms: [term(60000, '2020-01-01')], area_sqm: 100, cost_cents: 3000000, announced_properly: true, announced_cents: 30000 };
  assert.equal(modernization(input).new_cents, 80000, '8 % von 30.000 € im Jahr');
  assert.equal(modernization({ ...input, cost_cents: 6000000 }).new_cents, 80000, 'unter 7 €/m²: höchstens 2 €/m²');
  const used = [term(70000, '2020-01-01', '2023-12-31'), term(90000, '2024-01-01', null, 'modernization')];
  assert.equal(modernization({ ...input, terms: used, cost_cents: 6000000 }).new_cents, 100000, '3 €/m² abzüglich 200 €');
  assert.equal(modernization({ ...input, funding_cents: 3000000 }).possible, false);
});

test('Vorauszahlung: Kosten durch die Monate, auf volle Euro zugunsten des Mieters, hoch wie runter', () => {
  const of = (cost_cents, { months = 12, ...more } = {}) => advance({ today: '2026-12-26', sides: [{ kind: 'service_advance', unit: 1, current_cents: 15000, cost_cents }], months, statement: 'NK-0001', period_to: '2025-12-31', ...more });
  assert.equal(of(200000).new_cents, 16600);
  assert.equal(of(160000).new_cents, 13300);
  assert.equal(of(100000, { months: 6 }).new_cents, 16600);
  assert.equal(of(180500).possible, false);
  assert.equal(of(200000).effective_on, '2027-02-01');
  assert.match(of(200000).notes.join(' '), /Bitte prüfen.*§ 560 Abs\. 4/);
  assert.match(of(200000, { rules: [] }).blockers[0], /Regel zur Wirkungsfrist/);
});

test('Wirkungsfristen stehen als Daten mit Fundstelle im Regelwerk, § 560 Abs. 4 umstritten', () => {
  for (const [key, uncertain] of [['effect_modernization', false], ['effect_modernization_delay', false], ['effect_advance', true]]) {
    const found = rules.ruleFor(key, 'Beispielort', '2027-01-01');
    assert.ok(found.uncertain === uncertain && /§ 5(59b|60)/.test(found.source), key);
  }
});
