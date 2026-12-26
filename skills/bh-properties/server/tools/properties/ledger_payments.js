'use strict';
const { tool } = require('../../lib/api');
const { str, limit } = require('../schema');

module.exports = tool('ledger_payments', 'GET', '/ledger-payments',
  'Payments of the rent accounts. view open (default) = not assigned yet, with proposals; view all or agreement for history.',
  { view: str('open | done | aside | all'), agreement: str('RA-….'), limit }, []);
