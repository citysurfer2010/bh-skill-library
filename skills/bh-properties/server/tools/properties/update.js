'use strict';
const { tool } = require('../../lib/api');
const { object, number, int, obj } = require('../schema');

module.exports = tool('update', 'PATCH', '/records/:object/:ref',
  'Change fields of a record. version from get; empty string clears a field.',
  { object, number, version: int('Current version.'), fields: obj('Changed values by field name.') }, ['object', 'number', 'version', 'fields']);
