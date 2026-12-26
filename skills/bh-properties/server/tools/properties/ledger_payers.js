'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('ledger_payers', 'GET', '/ledger/:ref/payers',
  'Confirmed payers (IBAN) of a tenancy.',
  { number: str('RA-….') }, ['number']);
