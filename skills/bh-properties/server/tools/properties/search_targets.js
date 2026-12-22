'use strict';
const { tool } = require('../../lib/api');
const { str, limit } = require('../schema');

module.exports = tool('search_targets', 'GET', '/link-targets',
  'Find contacts, documents or cases to link, with their exact numbers.',
  { kind: str('contact | document | case'), q: str('Search words.'), limit }, ['kind']);
