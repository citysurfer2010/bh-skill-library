'use strict';
const { tool } = require('../../lib/api');
const { str, limit } = require('../schema');

module.exports = tool('overview', 'GET', '/overview',
  'Units with tenant, cold rent, advance, house money, contract end and gaps. Use for "what is missing?".',
  { q: str('Address, unit number, tenant.'), usage: str('rented | own_use | vacant'), gaps: str('1 = only units with gaps.'), limit });
