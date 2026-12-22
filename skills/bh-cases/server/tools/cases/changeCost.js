'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('changeCost', 'PATCH', '/cases/:ref/costs/:id', 'Change a cost row.', { number, id, ...costFields }, ['number', 'id']);
