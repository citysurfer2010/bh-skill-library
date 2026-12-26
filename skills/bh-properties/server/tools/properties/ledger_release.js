'use strict';
const { tool } = require('../../lib/api');
const { str, int } = require('../schema');

module.exports = tool('ledger_release', 'POST', '/ledger-payments/:ref/release',
  'Release the assignment of a payment (all parts, or one share) with the reason.',
  { number: str('ZB-….'), share: int('Share id.'), reason: str('Why.') }, ['number', 'reason']);
