'use strict';
/** A flat with everything a settlement needs, for the review tests. Example data only. */
const assert = require('node:assert/strict');
require('./helpers');
const records = require('../lib/records');
const utility = require('../lib/utility');
const overview = require('../lib/overview');
const external = require('../lib/external-apps');
const { closeDb, one } = require('../lib/db');

const me = { email: 'anna@beispiel.de', role: 'admin', via: 'web' };
const make = (object, body) => records.create(object, body, me);
let n = 0;

/** A flat with tenant, rent, tax notice and a cost statement of 2025. */
function flat({ start = '2020-01-01', end = null, draft = false, status = 'complete', items, advance = 10000 } = {}) {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}` }).number;
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n), zip: '10115', city: 'Berlin' }).number;
  const unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat' }).number;
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, ...(end ? { end_on: end } : {}), draft, children: {
    agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }],
    term: [{ kind: 'cold_rent', amount_cents: 70000, valid_from: start }, { kind: 'service_advance', amount_cents: advance, valid_from: start }] } }).number;
  make('tax_notice', { unit, annual_cents: 36500, valid_from: '2020-01-01' });
  const statement = make('cost_statement', { unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status,
    children: { cost_item: items || [{ cost_type: 'water', amount_cents: 36500 }] } }).number;
  return { property, building, unit, agreement, statement };
}
const save = (f, more = {}) => utility.saveDraft(f.agreement, { year: 2025, ...more }, me);
const release = (p, more = {}) => utility.release(p.statement.number, { version: p.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten', ...more }, me);
const fails = (fn, status, pattern) => assert.throws(fn, (e) => e.status === status && pattern.test(e.message), `${status} ${pattern}`);
const itemOf = (f) => records.list('cost_item', { cost_statement: f.statement }).items[0];

module.exports = { records, utility, overview, external, closeDb, one, me, make, flat, save, release, fails, itemOf };
