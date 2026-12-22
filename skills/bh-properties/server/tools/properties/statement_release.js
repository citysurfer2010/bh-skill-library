'use strict';
const { tool } = require('../../lib/api');
const { number, int, str, bool } = require('../schema');

module.exports = tool('statement_release', 'POST', '/statements/:ref/release',
  'Fix a saved draft (NK-…): it cannot be changed afterwards. Ask the person first.',
  { number, version: int('Version of the draft.'), confirm_scheduled_prepayments: bool('Person confirmed advances as agreed.'), confirm_co2_checked: bool('Person checked the CO2 share.'), confirm_missing_costs: bool('Person releases although costs are missing.'), missing_costs_reason: str('Why, in the words of the person.') }, ['number', 'version']);
