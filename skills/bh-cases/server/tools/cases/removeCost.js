'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('removeCost', 'DELETE', '/cases/:ref/costs/:id', 'Remove a cost row entered by mistake. Ask the person first.', { number, id }, ['number', 'id']);
