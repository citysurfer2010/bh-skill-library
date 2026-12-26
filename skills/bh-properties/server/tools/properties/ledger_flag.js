'use strict';
const { tool } = require('../../lib/api');
const { str, bool } = require('../schema');

module.exports = tool('ledger_flag', 'POST', '/ledger/:ref/flags',
  'Flag a claim: no_auto (not settled automatically) or no_overdue (not reported as overdue, optionally until a day). Needs the reason of the person.',
  { number: str('RA-….'), item: str('Claim MP-….'), flag: str('no_auto | no_overdue'), active: bool('false removes it.'), until: str('YYYY-MM-DD.'), reason: str('Why.') }, ['number', 'item', 'flag', 'reason']);
