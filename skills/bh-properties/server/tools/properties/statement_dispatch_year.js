'use strict';
const { tool } = require('../../lib/api');
const { int } = require('../schema');

module.exports = tool('statement_dispatch_year', 'POST', '/letters/dispatch',
  'Hand every released letter of a year that is not handed over yet to BH Versand. Nothing is sent. Only if the person asks.',
  { year: int('Year the billing periods end in.') }, ['year']);
