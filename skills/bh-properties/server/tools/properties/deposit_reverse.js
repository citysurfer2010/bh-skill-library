'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('deposit_reverse', 'POST', '/movements/:ref/reverse',
  'Reverse a deposit movement (KB-…) by a counter booking; movements are never changed or deleted.',
  { number, booked_on: str('YYYY-MM-DD (default today).'), note: str('Why.') }, ['number']);
