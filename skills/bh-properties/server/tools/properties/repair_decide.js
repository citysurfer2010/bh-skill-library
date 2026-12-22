'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('repair_decide', 'POST', '/agreements/:ref/repairs',
  'Accept or reject proposed small repairs (see preview.repairs). Only what the person decided.',
  { number, year: int('Calendar year.'), period_from: str('Instead of year.'), period_to: str('Instead of year.'),
    items: { type: 'array', description: 'cost_ref from preview.repairs, decision accepted | rejected, optional reason.', items: { type: 'object', properties: { cost_ref: str('From the preview.'), decision: str('accepted | rejected'), reason: str('Voluntary.') }, required: ['cost_ref', 'decision'] } } }, ['number', 'items']);
