'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf } = require('../schema');

module.exports = tool('skipAction', 'POST', '/cases/:ref/tasks/skip', 'An action will not be done, with the reason the person gave (never invent one). action = id of a stored one, or kind (and field for date) of a derived one.',
  { number, reason: str('Why, in German.'), action: { type: 'integer', description: 'id of a stored action' }, kind: oneOf(['next', 'plan', 'date', 'payment']), field: str() }, ['number', 'reason']);
