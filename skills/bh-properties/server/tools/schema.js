'use strict';
/** Parameters shared by the tools. */
const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const obj = (description) => ({ type: 'object', description });
const bool = (description) => ({ type: 'boolean', description });
const list = (description) => ({ type: 'array', items: { type: 'object' }, description });
const any = (description) => ({ description });
const object = { type: 'string', description: 'Object name (see schema).', enum: ['property', 'building', 'unit', 'property_role', 'agreement', 'agreement_unit', 'agreement_party', 'term', 'meter', 'meter_reading', 'deposit', 'deposit_claim', 'deposit_movement', 'deposit_settlement', 'charge', 'tax_notice', 'contract', 'bank_account', 'account_assignment', 'cost_statement', 'cost_item', 'cost_exclusion', 'utility_statement', 'utility_line', 'repair_decision', 'standing_order', 'standing_order_item', 'link'] };
const number = str('Record number, e.g. U-0001 (unit), RA-0001 (agreement), KT-0001 (deposit), Z-0001 (meter).');
const limit = int('At most this many entries (default 25); the answer says "x von y".');

module.exports = { str, int, bool, obj, list, any, object, number, limit };
