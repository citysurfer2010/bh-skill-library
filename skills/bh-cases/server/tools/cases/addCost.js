'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('addCost', 'POST', '/cases/:ref/costs', 'Add a cost row to a case.', { number, ...costFields }, ['number', 'description', 'amount_cents']);
