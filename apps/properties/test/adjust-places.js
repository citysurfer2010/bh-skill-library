'use strict';
/** Invented rules of invented towns, in the form they are entered in: 'body' for the interface, 'RULES' as the calculators read them. */
const rules = require('../lib/adjust-rules');

const entry = (rule, place, value, valid_from, valid_to, source, more = {}) => ({ kind: 'place_rule', rule, place, value, valid_from, valid_to, source, checked_on: '2026-12-01', uncertain: false, ...more });
const table = (place, value, from, to) => entry('rent_table', place, value, from, to, `Amtsblatt ${place}`, { qualified: true });
const BODIES = [
  entry('cap', 'Musterstadt', 20, '', '', 'Keine Verordnung für Musterstadt gefunden', { uncertain: true }),
  entry('rent_brake', 'Musterstadt', false, '', '', 'Keine Verordnung für Musterstadt gefunden', { uncertain: true }),
  table('Musterstadt', 'Mietspiegel Musterstadt 2026', '2026-01-31', '2028-01-30'),
  entry('cap', 'Beispielort', 15, '2023-05-11', '2028-05-10', 'Verordnung Beispielort, § 1'),
  entry('rent_brake', 'Beispielort', true, '2026-01-01', '2029-12-31', 'Verordnung Beispielort, § 3'),
  table('Beispielort', 'Mietspiegel Beispielort 2026', '2026-05-28', '2028-05-27'),
  entry('cap', 'Beispielort Süd', 15, '2025-07-01', '2027-06-30', 'Verordnung Beispielort Süd, § 2'),
  entry('rent_brake', 'Beispielort Süd', true, '2026-01-01', '2027-06-30', 'Verordnung Beispielort Süd, § 3'),
  table('Beispielort Süd', 'Mietspiegel Beispielort Süd 2025 bis 2027', '2025-07-01', '2027-06-30'),
];
const RULES = [...rules.RULES, ...BODIES.map((b) => ({ key: b.rule, place: b.place, value: b.value, from: b.valid_from, to: b.valid_to, source: b.source, checked_on: b.checked_on, uncertain: b.uncertain, qualified: b.qualified }))];

module.exports = { BODIES, RULES };
