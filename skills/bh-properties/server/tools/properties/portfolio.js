'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('portfolio', 'GET', '/portfolio',
  'Properties with their buildings and unit counts.',
  {});
