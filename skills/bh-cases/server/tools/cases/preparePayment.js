'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('preparePayment', 'PUT', '/cases/:ref/payment', 'Prepare or change the payment of a case in BH Finanzen. Moves no money; a person confirms it in the browser.', {
  number, amount_cents: cents, payee: { type: 'object', description: '{ref: C000001} or {label}' }, iban: str('empty: from the contact'), bic: str(), reference: str('number is put in front'),
  due_on: str('YYYY-MM-DD'), paid_from: str('account'), reason: oneOf(['credit', 'deposit', 'invoice', 'hoa_backpayment', 'property_tax', 'refund', 'other']), cost_id: { type: 'integer', description: 'cost row it pays' },
}, ['number']);
