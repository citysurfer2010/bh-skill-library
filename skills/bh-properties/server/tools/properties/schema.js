'use strict';
const { tool } = require('../../lib/api');
const { object } = require('../schema');

module.exports = tool('schema', 'GET', '/schema',
  'Objects and their fields. Without object: only the names. Call with object before create or update.',
  { object });
