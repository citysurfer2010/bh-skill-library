'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('deposit_settlement_reverse', 'POST', '/settlements/:ref/reverse',
  'Storno of a deposit settlement (KA-…): a counter entry with the reason; a settlement is never changed or deleted.',
  { number, note: str('Why (required).') }, ['number', 'note']);
