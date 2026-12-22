'use strict';
const { tool } = require('../../lib/api');
const { object, number, int } = require('../schema');

module.exports = tool('archive', 'DELETE', '/records/:object/:ref',
  'Archive (never delete). Parts go with their parent; other records pointing here block it.',
  { object, number, version: int('Current version.') }, ['object', 'number', 'version']);
