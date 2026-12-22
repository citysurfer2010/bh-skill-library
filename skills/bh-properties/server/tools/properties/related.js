'use strict';
const { tool } = require('../../lib/api');
const { number } = require('../schema');

module.exports = tool('related', 'GET', '/units/:ref/related',
  'Open cases of a unit and the DMS page with its documents (needs the finance match).',
  { number }, ['number']);
