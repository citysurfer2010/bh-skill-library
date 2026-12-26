'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('rent_steps', 'GET', '/rent-steps',
  'Next rent step (Staffel) of every tenancy with its state: planned day of the reminder e-mail, sent, or why none goes out; enabled and lead_days of the switch.', {});
