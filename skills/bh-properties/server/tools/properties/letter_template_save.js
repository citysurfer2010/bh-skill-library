'use strict';
const { tool } = require('../../lib/api');
const { obj, any } = require('../schema');

module.exports = tool('letter_template_save', 'POST', '/letter-template',
  'Change the wording of the statement letter. texts: { key: wording }; reset: list of keys (or true) back to the standard. Applies to letters released from now on. Only if the person asks.',
  { texts: obj('Key → new wording.'), reset: any('true or list of keys.') });
