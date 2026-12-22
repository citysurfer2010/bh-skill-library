'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('listCosts', 'GET', '/cases/:ref/costs', 'Cost rows of a case with sums (total, paid, open, refunded).', { number }, ['number']);
