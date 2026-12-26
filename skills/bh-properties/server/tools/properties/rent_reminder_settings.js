'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('rent_reminder_settings', 'GET', '/rent-steps/settings', 'Switch of the automatic rent step reminder: enabled, lead_days, who switched it on, last run.', {});
