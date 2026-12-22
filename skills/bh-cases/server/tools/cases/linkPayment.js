'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('linkPayment', 'POST', '/cases/:ref/payment/link', 'Link an open invoice of BH Finanzen to the case (see paymentSuggestions). Moves no money; a person confirms in the browser.', {
  number, finance_id: { type: 'integer' }, reason: str(),
}, ['number', 'finance_id']);
