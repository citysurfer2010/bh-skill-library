'use strict';
const { tool } = require('../../lib/api');
const { number, int } = require('../schema');

module.exports = tool('get_dossier', 'GET', '/dossiers/:object/:ref',
  'One record with details and related lists in both directions, e.g. a deposit with movements, claims and settlements, a meter with readings and consumption, a bank account with everything that uses it.',
  { object: { type: 'string', enum: ['agreement', 'deposit', 'meter', 'contract', 'bank_account', 'property', 'building', 'unit'] }, number, events: int('History entries (default 10).') }, ['object', 'number']);
