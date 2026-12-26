'use strict';
const { tool } = require('../../lib/api');
const { str, int } = require('../schema');

module.exports = tool('rent_adjustment_discard', 'POST', '/rent-adjustments/:ref/discard',
  'Discard a proposal (status „Vorschlag“ only) with the person\'s reason.', { number: str('MA-0001.'), version: int('From rent_adjustment.'), reason: str('Why.') }, ['number', 'version', 'reason']);
