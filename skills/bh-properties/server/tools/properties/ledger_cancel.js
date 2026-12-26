'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('ledger_cancel', 'POST', '/ledger-bookings/:ref/cancel',
  'Cancel a booking (MB-…) by counter postings, with the reason of the person.',
  { number: str('MB-….'), reason: str('Why.') }, ['number', 'reason']);
