'use strict';
const { tool } = require('../../lib/api');
const { number, str, bool } = require('../schema');

module.exports = tool('weg_change', 'POST', '/places/:ref/management-change',
  'Change of management and/or house money account of a property (P-…) from a day: old entries end the day before. Ask the person first.',
  { number, from: str('YYYY-MM-DD, first day of the new one.'), manager_ref: str('New management, contact C000001.'), manager_label: str('Its name.'), purpose: str('house_money (default) | reserve.'),
    iban: str('New account.'), holder: str('Holder.'), label: str('Label.'), bic: str('BIC.'), bank_name: str('Bank.'), source_note: str('Where the data come from.'), valid_from_estimated: bool('Start is an estimate.'), preview: bool('Only say what would end and begin.') }, ['number', 'from']);
