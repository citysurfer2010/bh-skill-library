'use strict';
const { tool } = require('../../lib/api');
const { str, bool } = require('../schema');

module.exports = tool('ledger_run', 'POST', '/ledger/run',
  'Run the monthly claims for all tenancies (or one), read the bank and assign clear payments; returns totals. Use dry_run first: it changes nothing and proposes a start (ledger_from) for every account not set up yet. Accounts without a start get nothing.',
  { dry_run: bool('Only report.'), fetch: bool('Read the bank bookings (default true).'), agreement: str('Only this one, RA-….') }, []);
