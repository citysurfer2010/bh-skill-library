'use strict';
const { tool } = require('../../lib/api');
const { bool, int } = require('../schema');

module.exports = tool('rent_reminder_save', 'POST', '/rent-steps/settings',
  'Switch the automatic rent step reminder off, or set the lead days (only while off). Switching on is for a person in the app only. Only if the person asks.',
  { enabled: bool('Only false works here.'), lead_days: int('Days before the step, 1 to 180.') });
