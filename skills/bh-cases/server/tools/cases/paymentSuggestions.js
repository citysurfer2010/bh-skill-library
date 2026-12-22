'use strict';
const { tool } = require('../../lib/api');
const { number, str, cents } = require('../schema');

module.exports = tool('paymentSuggestions', 'GET', '/cases/:ref/payment/suggestions', 'Payee and IBAN as in earlier bookings (with their date) and open invoices that could be linked instead of a second order.', {
  number, payee: str(), iban: str(), reason: str('see getPayment'), amount_cents: cents,
}, ['number']);
