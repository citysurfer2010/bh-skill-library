'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('rent_adjustment_run', 'POST', '/rent-adjustments/run',
  'The daily run now: proposals, statuses by calendar, actions for deadlines. Sends nothing to tenants.', {});
