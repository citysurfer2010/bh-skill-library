'use strict';
const { tool } = require('../../lib/api');
const { number } = require('../schema');

module.exports = tool('delete', 'DELETE', '/cases/:ref', 'Delete an own, empty case (no sub cases, links, comments or changes by others). Otherwise cancel it with update.', { number }, ['number']);
