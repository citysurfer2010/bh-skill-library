'use strict';
const { tool } = require('../../lib/api');
const { object, str, obj, limit } = require('../schema');

module.exports = tool('list', 'GET', '/records/:object',
  'Records of one object. filter takes reference, choice and contact fields, e.g. {"unit":"U-0001"}.',
  { object, q: str('Search words.'), filter: obj('Field filters.'), archived: str('1 = archived ones.'), limit }, ['object']);
