'use strict';
const { tool } = require('../../lib/api');
const { number } = require('../schema');

module.exports = tool('get', 'GET', '/cases/:ref', 'One case with all fields, sub cases, required documents, links and history. Gives the version needed by update.', { number }, ['number']);
