'use strict';
const { tool } = require('../../lib/api');
const { str, int, bool } = require('../schema');

module.exports = tool('ledger_payment', 'POST', '/ledger-payments',
  'Enter a payment by hand (platform, cash, transfer without bank fetch) or a payout (direction out). purpose deposit is only a note. Nothing is transferred.',
  { agreement: str('RA-….'), booked_on: str('YYYY-MM-DD.'), amount_cents: int('Positive cents.'), direction: str('in | out'), method: str('platform | cash | transfer'), fee_cents: int('Platform fee.'), text: { type: 'string' }, purpose: str('rent | deposit'), document_ref: str('D….'), month: str('YYYY-MM.'), kind: str('Claim kind.'), item: str('MP-….'), external_key: { type: 'string' }, confirm_duplicate: bool('Only after the person said it is a second payment.') }, ['agreement', 'booked_on', 'amount_cents', 'method']);
