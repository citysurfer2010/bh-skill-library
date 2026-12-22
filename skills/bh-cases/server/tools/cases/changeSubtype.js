'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('changeSubtype', 'PATCH', '/case-types/:key/subtypes/:sub', 'Rename, hide or move a sub type. A used one is never removed.', {
  type: str('type key'), subtype: str('sub type key'), label: str(), hidden: { type: 'boolean' }, position: { type: 'integer', description: '0 = first' },
}, ['type', 'subtype']);
