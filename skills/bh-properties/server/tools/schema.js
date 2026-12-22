'use strict';
/** Parameters shared by the tools. */
const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const obj = (description) => ({ type: 'object', description });
const bool = (description) => ({ type: 'boolean', description });
const object = { type: 'string', description: 'Object name (see schema).', enum: ['property', 'building', 'unit', 'property_role', 'agreement', 'agreement_unit', 'agreement_party', 'term', 'charge', 'tax_notice', 'contract', 'bank_account', 'account_assignment', 'cost_statement', 'cost_item', 'utility_statement', 'utility_line', 'link'] };
const number = str('Record number, e.g. U-0001 (unit), RA-0001 (agreement).');
const limit = int('At most this many entries (default 25); the answer says "x von y".');

module.exports = { str, int, bool, obj, object, number, limit };
