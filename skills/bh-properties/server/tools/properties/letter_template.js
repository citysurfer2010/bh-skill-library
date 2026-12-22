'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('letter_template', 'GET', '/letter-template', 'The fixed wording of the statement letter: each text, the standard and the placeholders.', {});
