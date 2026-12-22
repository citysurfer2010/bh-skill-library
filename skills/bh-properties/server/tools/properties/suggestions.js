'use strict';
const { tool } = require('../../lib/api');
const { limit } = require('../schema');

module.exports = tool('suggestions', 'GET', '/suggestions',
  'Flats and contracts of the finance app that are not taken over yet.',
  { limit });
