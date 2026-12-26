'use strict';
const { tool } = require('../../lib/api');
const { str, int, bool } = require('../schema');

module.exports = tool('rent_adjustment_calculate', 'POST', '/agreements/:ref/rent-adjustments/calculate',
  'Calculate one type of rent adjustment for a tenancy, stores nothing: earliest day, maximum, calculation, blocking reasons.',
  { number: str('RA-0001.'), type: { type: 'string', enum: ['index', 'comparable', 'modernization', 'advance', 'agreement'] },
    new_cents: int('Monthly, at most the maximum.'), justification: str('Reason (modernization, agreement: required).'), document_ref: str('D….'),
    term_kind: str('agreement: cold_rent|service_advance|…'), effective_on: str('agreement: first of a month.'),
    cost_cents: int('modernization.'), maintenance_cents: int('modernization: deducted.'), funding_cents: int('modernization: deducted.'),
    announced_properly: bool('modernization: announced properly?'), announced_cents: int('modernization: announced monthly increase.') }, ['number', 'type']);
