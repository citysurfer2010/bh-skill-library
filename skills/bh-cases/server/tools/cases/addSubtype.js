'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('addSubtype', 'POST', '/case-types/:key/subtypes', 'Add a sub type (trade) to a case type; an existing name is answered with that entry.', {
  type: str('type key'), label: str(),
}, ['type', 'label']);
