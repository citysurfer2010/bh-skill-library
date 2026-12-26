'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('rent_adjustment', 'GET', '/rent-adjustments/:ref',
  'One rent adjustment: amounts, calculation in plain words, deadlines, history, hint whether the new amount was paid.', { number: str('MA-0001.') }, ['number']);
