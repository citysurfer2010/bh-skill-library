'use strict';
const { tool } = require('../../lib/api');
const { number, int } = require('../schema');

module.exports = tool('unit', 'GET', '/units/:ref/dossier',
  'One unit with agreements, parties, terms, charges, tax, cost statements, contracts, accounts, latest history.',
  { number, events: int('History entries (default 10).') }, ['number']);
