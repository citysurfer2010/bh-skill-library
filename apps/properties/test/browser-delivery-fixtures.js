'use strict';
/** Released statements for browser-delivery.test.js. Invented data only. */
const { me, repairs, last } = require('./browser-stubs');

const utility = () => require('../lib/utility');
const records = () => require('../lib/records');
const released = (agreement) => {
  const draft = utility().saveDraft(agreement, { year: last }, me);
  utility().release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Beispielfall' }, me);
  return draft.statement.number;
};
let filled = false;
function fill() {
  if (filled) return;
  repairs(me);
  // a paper of its own: the owners' statement is never proposed as an attachment
  records().create('cost_statement', { unit: 'U-0001', period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'own', status: 'complete', document_ref: 'D000001' }, me);
  records().create('link', { agreement: 'RA-0001', kind: 'case', ref: 'V000001', label: 'Nebenkosten' }, me);
  released('RA-0001');
  filled = true;
}

/** A further flat of the year with its own tenant; → number of its released statement. */
function another(n, tenant) {
  const make = (object, body) => records().create(object, body, me).number;
  const unit = make('unit', { building: 'B-0001', unit_no: `WE ${n}`, kind: 'flat', area_sqm: 40 });
  const start = `${last - 1}-01-01`;
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, children: {
    agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: `C00001${n % 10}`, contact_label: tenant }],
    term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: start }, { kind: 'service_advance', amount_cents: 1000, valid_from: start }] } });
  make('property_role', { unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Erika Mustermann', share_pct: 100 });
  make('account_assignment', { bank_account: 'BA-0001', unit, purpose: 'rent' });
  make('cost_statement', { unit, period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 36500 }] } });
  return released(agreement);
}

module.exports = { utility, records, fill, another };
