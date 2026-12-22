'use strict';
/** All objects in the order their tables are created. */
const estate = require('./objects-estate');
const letting = require('./objects-letting');
const deposit = require('./objects-deposit');
const meter = require('./objects-meter');
const payments = require('./objects-payments');

const ORDER = ['property', 'building', 'unit', 'agreement', 'bank_account', 'property_role', 'charge', 'tax_notice', 'contract', 'account_assignment',
  'agreement_unit', 'agreement_party', 'term', 'cost_exclusion', 'meter', 'meter_reading',
  'deposit', 'deposit_claim', 'deposit_movement', 'deposit_settlement', 'cost_statement', 'cost_item', 'utility_statement', 'utility_line', 'repair_decision', 'standing_order', 'standing_order_item', 'link'];
const all = { ...estate, ...letting, ...deposit, ...meter, ...payments };
const OBJECTS = Object.fromEntries(ORDER.map((k) => [k, { key: k, ...all[k] }]));

/** Fields of other objects that point at this one. */
const referencesTo = (key) => Object.values(OBJECTS).flatMap((o) => Object.entries(o.fields).filter(([, d]) => d.type === 'ref' && d.ref === key).map(([name]) => ({ object: o, name })));

module.exports = { OBJECTS, referencesTo };
