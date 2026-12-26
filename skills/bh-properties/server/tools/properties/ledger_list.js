'use strict';
const { tool } = require('../../lib/api');
const { str, limit } = require('../schema');

module.exports = tool('ledger_list', 'GET', '/ledger',
  'Tenant accounts with balance, overdue amount and notices. Views: all, arrears, credit, notices. Amounts in cents, positive balance = the tenant owes.',
  { view: str('all | arrears | credit | notices'), q: str('Search words.'), limit }, []);
