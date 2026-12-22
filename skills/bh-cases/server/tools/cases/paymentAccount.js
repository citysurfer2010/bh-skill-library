'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('paymentAccount', 'PUT', '/cases/:ref/payment/account', 'Change the account an open payment is paid from (see accounts). Payee, IBAN and amount stay.', {
  number, paid_from: str('account name'), finance_id: { type: 'integer', description: 'if several are open (getPayment all)' },
}, ['number', 'paid_from']);
