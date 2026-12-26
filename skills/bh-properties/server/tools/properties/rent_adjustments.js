'use strict';
const { tool } = require('../../lib/api');
const { str, limit } = require('../schema');

module.exports = tool('rent_adjustments', 'GET', '/rent-adjustments',
  'Rent adjustments (Mietanpassungen): per tenancy and position what is possible now, soon or blocked (with reasons), open MA-…, potential per month and year, and the legal rules.',
  { view: { type: 'string', enum: ['possible', 'soon', 'waiting', 'todo', 'effective', 'blocked', 'all'] }, q: str('Search: number, tenant, kind.'), limit });
