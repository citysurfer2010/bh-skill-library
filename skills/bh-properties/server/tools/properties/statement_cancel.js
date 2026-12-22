'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('statement_cancel', 'POST', '/statements/:ref/cancel',
  'Cancel (storno) a released statement (NK-…) as a version of its own; the released one stays readable. Ask the person first.',
  { number, version: int('Version of the released statement.'), reason: str('Why it is cancelled.') }, ['number', 'version', 'reason']);
