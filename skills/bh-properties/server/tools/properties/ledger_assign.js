'use strict';
const { tool } = require('../../lib/api');
const { str, bool, list } = require('../schema');

module.exports = tool('ledger_assign', 'POST', '/ledger-payments/:ref/assign',
  'Assign or split a payment (ZB-…). parts: {target: rent|deposit|not_rent|link|return, agreement, amount_cents, month, kind, item, reason, payment}. return needs payment (the counter booking) and reason. Only after the person confirmed.',
  { number: str('ZB-….'), parts: list('Parts.'), remember: bool('Remember the payer IBAN (default true).') }, ['number', 'parts']);
