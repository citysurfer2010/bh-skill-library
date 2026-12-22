'use strict';
const { tool } = require('../../lib/api');
const { number, int, bool } = require('../schema');

module.exports = tool('statement_release', 'POST', '/statements/:ref/release',
  'Fix a saved draft (NK-…): it cannot be changed afterwards. Ask the person first.',
  { number, version: int('Version of the draft.'), confirm_scheduled_prepayments: bool('Person confirmed advances as agreed.') }, ['number', 'version']);
