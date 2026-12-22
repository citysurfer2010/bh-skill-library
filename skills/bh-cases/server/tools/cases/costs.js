'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('costs', 'GET', '/costs', 'Costs across cases with case, trade, company, proof and payment, e.g. repair costs of a flat.', {
  unit: str('flat key'), from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD'), type: str('type key, e.g. damage'),
});
