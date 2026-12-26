'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('rent_reminder_preview', 'GET', '/rent-steps/preview',
  'The reminder e-mail before a rent step as it would go out (recipients, subject, text). Reads only, sends nothing.',
  { key: str('Stage from rent_steps, e.g. RA-0001:2027-01-01; without it the next one.') });
