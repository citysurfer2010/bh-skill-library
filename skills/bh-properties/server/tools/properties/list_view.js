'use strict';
const { tool } = require('../../lib/api');
const { str, int, limit } = require('../schema');

module.exports = tool('list_view', 'GET', '/lists/:list',
  'Ready made list with a view and the counters of all views. Views: units all|rented|vacant|own_use|parking|gaps; agreements running|upcoming|terminated|fixed_term|ended|all; deposits all|open|complete|settling|withheld|wrong_account|settled (with totals, also per account); statements all|missing|ready|draft|released|done; contracts running|cancel_soon|check_due|check_unknown|direct_debit|transfer|ended|all; accounts all|rent|deposit|weg|ended; payments all|adjust|no_order|mismatch; repairs all|billable|unpaid|check_clause|billed|landlord.',
  { list: { type: 'string', enum: ['units', 'agreements', 'deposits', 'statements', 'contracts', 'accounts', 'payments', 'repairs'] }, view: str('View key.'), q: str('Search words.'), year: int('statements, repairs: calendar year.'), limit }, ['list']);
