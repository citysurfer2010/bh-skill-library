'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('ledger_payment_cancel', 'POST', '/ledger-payments/:ref/cancel',
  'Cancel a payment entered by hand. Bank bookings are never cancelled, only released.',
  { number: str('ZB-….'), reason: str('Why.') }, ['number', 'reason']);
