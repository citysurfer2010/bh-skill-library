'use strict';
const { tool } = require('../../lib/api');
const { number, bool, int, str } = require('../schema');

module.exports = tool('statement_read_house_money', 'POST', '/statements/:ref/house-money',
  'Read the rows of the stored owners\' statement (Hausgeldabrechnung) into a draft (NK-…) and compute it again. Rows a tenant does not pay are entered as not allocatable. Answers reading: true while a scan is still being read: call again. If something does not add up nothing is written and house_money.problems says why; ask the person before accept.',
  { number, version: int('Version of the draft.'), accept: str('house_money[].reading of the answer that was shown: take over exactly these rows in spite of the problems, only after the person has looked at them.'), settled: bool('The person compared the paper: what stayed open is settled.') }, ['number', 'version']);
