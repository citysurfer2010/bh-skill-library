'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('document_templates', 'GET', '/document-templates',
  'Our templates (contracts, letters, confirmations) in the Drive folder 03_Vorlagen, and the placeholders BH Immobilien fills by itself.', {}, []);
