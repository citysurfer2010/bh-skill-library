'use strict';
const { tool } = require('../../lib/api');
const { number, str, bool } = require('../schema');

module.exports = tool('weg_account', 'GET', '/units/:ref/weg-account',
  'The WEG account a house money payment of a flat (U-… or finance key) goes to on a day (default today), with hints; suggest=true also reads the bookings for a proposal. Stores nothing.',
  { number, on: str('Day of the payment, YYYY-MM-DD.'), purpose: str('house_money (default) | reserve.'), suggest: bool('Read bookings for a proposal.') }, ['number']);
