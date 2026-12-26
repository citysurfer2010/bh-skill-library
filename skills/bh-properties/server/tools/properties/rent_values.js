'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('rent_values', 'GET', '/rent-values',
  'Entered consumer price index values and rent table values per unit, with source and date. Entering them is for a person in the app.', {});
