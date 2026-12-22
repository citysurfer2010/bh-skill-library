'use strict';
/** All objects in the order their tables are created. */
const estate = require('./objects-estate');
const letting = require('./objects-letting');

const ORDER = ['property', 'building', 'unit', 'agreement', 'bank_account', 'property_role', 'charge', 'tax_notice', 'contract', 'account_assignment',
  'agreement_unit', 'agreement_party', 'term', 'cost_statement', 'cost_item', 'utility_statement', 'utility_line', 'link'];
const all = { ...estate, ...letting };
const OBJECTS = Object.fromEntries(ORDER.map((k) => [k, { key: k, ...all[k] }]));

/** Fields of other objects that point at this one. */
const referencesTo = (key) => Object.values(OBJECTS).flatMap((o) => Object.entries(o.fields).filter(([, d]) => d.type === 'ref' && d.ref === key).map(([name]) => ({ object: o, name })));

module.exports = { OBJECTS, referencesTo };
