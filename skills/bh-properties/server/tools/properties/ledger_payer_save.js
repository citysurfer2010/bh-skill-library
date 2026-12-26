'use strict';
const { tool } = require('../../lib/api');
const { str, bool } = require('../schema');

module.exports = tool('ledger_payer_save', 'POST', '/ledger/:ref/payers',
  'Add or remove a confirmed payer IBAN of a tenancy, only as the person says.',
  { number: str('RA-….'), iban: { type: 'string' }, name: { type: 'string' }, remove: { type: 'boolean' } }, ['number', 'iban']);
