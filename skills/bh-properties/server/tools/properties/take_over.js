'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('take_over', 'POST', '/suggestions/take-over',
  'Take over one suggestion after the person confirmed where it belongs. Never guess building or number.',
  { kind: str('unit | contract'), ref: str('Finance key from suggestions.'), building: str('unit: building number.'), unit_no: str('unit: number.'), unit_kind: str('flat | parking | cellar | commercial'), usage: str('own_use or empty (rented is computed)'), type: str('contract: contract type key.'), unit: str('contract: unit number. unit: connect this existing unit.'), property: str('contract: instead of unit.') }, ['kind', 'ref']);
