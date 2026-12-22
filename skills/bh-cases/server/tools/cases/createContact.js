'use strict';
const { tool } = require('../../lib/api');
const { str, oneOf } = require('../schema');

module.exports = tool('createContact', 'POST', '/contacts', 'Create a company (or person) in BH Kontakte for a case field. Search first with search_targets.', {
  name: str(), type: oneOf(['company', 'person']), phone: str(), email: str(),
}, ['name']);
