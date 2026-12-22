'use strict';
const { tool } = require('../../lib/api');
const { number, int, str, bool } = require('../schema');

module.exports = tool('statement_save', 'POST', '/agreements/:ref/statements',
  'Keep the preview as a draft (recomputes an existing draft). No letter, nothing sent.',
  { number, year: int('Calendar year.'), period_from: str('Instead of year.'), period_to: str('Instead of year.'), paid_override_cents: int('Advances really paid.'), heating_override_cents: int('Interim reading: heating.'), hot_water_override_cents: int('Interim reading: hot water.'), cold_water_override_cents: int('Interim reading: cold water and drainage.'),
    heating_method: str('Part year: reading | degree_days | days.'), heating_source: str('Heating billed twice: weg | meter | own.'), heating_override_co2_deducted: bool('Reading already without landlord CO2.'), correct: bool('New version of a released one.'), repairs_only: bool('Repair costs alone.'), version: int('Version of the existing draft.') }, ['number']);
