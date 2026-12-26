'use strict';
const { tool } = require('../../lib/api');
const { str, int } = require('../schema');

module.exports = tool('ledger_start', 'POST', '/ledger/:ref/settings',
  'Set up or change an account: the month it begins and the opening balance (positive = the tenant owes) with a note. version from ledger_account.settings.',
  { number: str('RA-….'), ledger_from: str('YYYY-MM.'), opening_cents: int('Cents, signed.'), opening_note: str('Required with a balance.'), version: int('settings.version, 0 if never set.') }, ['number', 'version']);
