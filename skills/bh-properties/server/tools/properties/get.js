'use strict';
const { tool } = require('../../lib/api');
const { object, number, int } = require('../schema');

module.exports = tool('get', 'GET', '/records/:object/:ref',
  'One record with its version (needed to change it) and latest history.',
  { object, number, events: int('History entries (default 10).') }, ['object', 'number']);
