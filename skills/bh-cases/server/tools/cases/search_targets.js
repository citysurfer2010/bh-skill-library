'use strict';
const { tool } = require('../../lib/api');
const { str, oneOf } = require('../schema');

module.exports = tool('search_targets', 'GET', '/link-targets', 'Find what a case can be linked to, with the exact ref to pass to link. Never guess a ref; if several match, ask.', {
  kind: oneOf(['unit', 'building', 'contact', 'document', 'contract', 'payment', 'case'], 'What to look for.'),
  q: str('Search words.'),
}, ['kind']);
