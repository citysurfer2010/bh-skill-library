'use strict';
const { tool } = require('../../lib/api');
const { str, bool } = require('../schema');

module.exports = tool('ledger_account', 'GET', '/ledger/:ref',
  'One tenant account (RA-…): balance, postings, months, open items, notices, advances paid per year, preview of 12 months, bookings.',
  { number: str('Agreement, e.g. RA-0001.'), include_reversed: bool('Also show reversed pairs.') }, ['number']);
