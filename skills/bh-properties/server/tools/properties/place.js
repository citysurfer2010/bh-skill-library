'use strict';
const { tool } = require('../../lib/api');
const { number, int } = require('../schema');

module.exports = tool('place', 'GET', '/places/:ref',
  'A building (B-…) or property (P-…) with units, roles, contracts and accounts.',
  { number, events: int('History entries (default 10).') }, ['number']);
