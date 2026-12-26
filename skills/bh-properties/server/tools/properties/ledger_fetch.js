'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('ledger_fetch', 'POST', '/ledger/fetch',
  'Read the bookings of the rent accounts from BH Finanzen and assign the clear ones. Nothing is changed in the bank or in BH Finanzen.',
  {}, []);
