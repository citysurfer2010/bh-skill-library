'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('rent_development', 'GET', '/agreements/:ref/rent-development',
  'Rent development of a tenancy: positions over time, next possible change per kind with reasons, its adjustments.', { number: str('RA-0001.') }, ['number']);
