'use strict';
const { tool } = require('../../lib/api');
const { object, obj, str } = require('../schema');

module.exports = tool('create', 'POST', '/records/:object',
  'Create a record (internal data, nothing is sent). Money in whole cents, dates YYYY-MM-DD, references as numbers. children creates parts at once, e.g. agreement: {agreement_unit:[..],agreement_party:[..],term:[..],deposit:[..]} (utility_arrangement is required). meter_reading: a correction names corrects and cancel_reason. deposit_settlement: amounts are computed. Money that moved on a deposit: object deposit_movement.',
  { object, fields: obj('Values by field name (see schema).'), children: obj('Parts created in the same step.'), external_key: str('Own unique key: a second call returns the existing record.') }, ['object', 'fields']);
