'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('statement_dispatch', 'POST', '/statements/:ref/dispatch',
  'Hand the released letter (PDF) of a statement (NK-…) to BH Versand as a shipment. Nothing is sent by this. Only if the person asks.',
  { number, version: int('Version of the statement.'), letter: str('Number of the letter the person saw (NB-…).') }, ['number', 'version']);
