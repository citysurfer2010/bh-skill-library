'use strict';
const { tool } = require('../../lib/api');
const { object, number, int } = require('../schema');

module.exports = tool('restore', 'POST', '/records/:object/:ref/restore',
  'Bring back an archived record with the parts archived together with it.',
  { object, number, version: int('Current version.') }, ['object', 'number', 'version']);
