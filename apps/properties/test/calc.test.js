'use strict';
/** Service charge calculation: leap year, move in and out, two tenants, changed advance, CO2, overrides, rounding. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculate, share, monthly } = require('../lib/utility-calc');

const year = (y) => ({ from: `${y}-01-01`, to: `${y}-12-31` });
const input = (over = {}) => ({
  period: year(2025), agreement: { from: '2020-01-01', to: null }, units: [{ unit: 1, label: 'Wohnung WE 1' }], statements: [{ unit: 1, status: 'complete' }],
  items: [{ unit: 1, label: 'Wasser', allocatable: 1, amount_cents: 36500 }, { unit: 1, label: 'Instandhaltung', allocatable: 0, amount_cents: 99999 }],
  notices: [{ unit: 1, from: '2025-01-01', to: null, annual_cents: 7300 }], terms: [{ kind: 'service_advance', amount_cents: 3000, from: '2020-01-01' }], ...over,
});
const only = (r, kind) => r.lines.filter((l) => l.kind === kind);

test('volles Jahr: umlagefähige Kosten + Grundsteuer − Vorauszahlungen', () => {
  const r = calculate(input());
  assert.deepEqual([r.costs_cents, r.tax_cents, r.prepayments_cents, r.result_cents], [36500, 7300, 36000, 7800]);
  assert.deepEqual(r.warnings.map((w) => w.slice(0, 24)), ['Wohnung WE 1: Gesamtkost', 'Vorauszahlung nach Soll ']);
  assert.deepEqual(r.blockers, []);
});

test('Rundung kaufmännisch in Cent, auch negativ', () => {
  assert.equal(share(1, 1, 2), 1);
  assert.equal(share(-1, 1, 2), -1);
  assert.equal(share(100, 1, 3), 33);
  assert.equal(share(200, 1, 3), 67);
  assert.equal(monthly(100, { from: '2025-02-15', to: '2025-02-28' }).cents, 50);
});

test('Schaltjahr: 366 Tage, Einzug am 01.03. zählt 306', () => {
  const r = calculate(input({ period: year(2024), agreement: { from: '2024-03-01' }, items: [{ unit: 1, label: 'Wasser', allocatable: 1, amount_cents: 36600 }], notices: [] }));
  assert.deepEqual([r.period_days, r.days, r.costs_cents], [366, 306, 30600]);
  assert.equal(r.prepayments_cents, 30000);
  assert.deepEqual(r.blockers, [], 'ohne Heizposten braucht das Teiljahr keine Methode');
});

test('Auszug und zwei Mieter: zusammen genau das Jahr', () => {
  const first = calculate(input({ agreement: { from: '2020-01-01', to: '2025-04-15' } }));
  const second = calculate(input({ agreement: { from: '2025-04-16', to: null } }));
  assert.equal(first.days + second.days, 365);
  assert.equal(first.costs_cents + second.costs_cents, 36500);
  assert.equal(first.tax_cents + second.tax_cents, 7300);
  assert.equal(first.prepayments_cents, 3 * 3000 + 1500);
});

test('Vorauszahlung im Jahr geändert: je Zeitraum eine Position', () => {
  const r = calculate(input({ terms: [{ kind: 'service_advance', amount_cents: 3000, from: '2020-01-01', to: '2025-06-30' }, { kind: 'service_advance', amount_cents: 4000, from: '2025-07-01' },
    { kind: 'heating_advance', amount_cents: 1000, from: '2025-01-01' }, { kind: 'cold_rent', amount_cents: 80000, from: '2020-01-01' }] }));
  assert.equal(r.prepayments_cents, 6 * 3000 + 6 * 4000 + 12 * 1000);
  assert.equal(only(r, 'prepayment').length, 3);
});

test('tatsächlich gezahlt ersetzt die Vorauszahlungen, auch mit 0', () => {
  const r = calculate(input({ paid_override: 0 }));
  assert.equal(r.prepayments_cents, 0);
  assert.equal(r.prepayments_calculated_cents, 36000);
  assert.equal(r.result_cents, 43800);
});

test('CO2-Anteil Vermieter nur, wenn noch nicht abgezogen', () => {
  const heat = (deducted) => calculate(input({ items: [{ unit: 1, label: 'Heizung', heating: 1, allocatable: 1, amount_cents: 100000, co2_landlord_cents: 5000, co2_deducted: deducted }] }));
  assert.equal(heat(0).co2_cents, 5000);
  assert.equal(heat(1).co2_cents, 0);
  assert.equal(heat(1).result_cents - heat(0).result_cents, 5000);
});

test('Heizkostenanteil laut Zwischenablesung ersetzt die Heizposten', () => {
  const r = calculate(input({ agreement: { from: '2025-07-01' }, heating_override: 12345, items: [{ unit: 1, label: 'Heizung', heating: 1, allocatable: 1, amount_cents: 100000 }] }));
  assert.equal(r.costs_cents, 12345);
  assert.equal(only(r, 'cost').length, 0);
});

test('Stellplatz nur für seine Zeit; Grundsteuerwechsel anteilig; Hinweise bei Lücken', () => {
  const r = calculate(input({ units: [{ unit: 1, label: 'Wohnung' }, { unit: 2, label: 'Stellplatz', from: '2025-07-01' }],
    statements: [{ unit: 1, status: 'partial' }], notices: [{ unit: 1, from: '2024-01-01', to: '2025-06-30', annual_cents: 36500 }, { unit: 1, from: '2025-07-01', annual_cents: 73000 }],
    terms: [{ kind: 'flat_fee', amount_cents: 100, from: '2020-01-01' }] }));
  assert.equal(r.tax_cents, 18100 + 36800);
  const text = r.warnings.join(' ');
  assert.match(r.blockers.join(' '), /nicht vollständig/);
  for (const part of [/Stellplatz: Für den Zeitraum fehlt die Hausgeldabrechnung/, /Stellplatz: Für den Zeitraum fehlt der Grundsteuerbescheid/, /Pauschale/]) assert.match(text, part);
});

test('außerhalb des Zeitraums: nichts, mit Hinweis', () => {
  const r = calculate(input({ agreement: { from: '2026-01-01' } }));
  assert.equal(r.result_cents, 0);
  assert.match(r.warnings[0], /nicht im Zeitraum/);
});
