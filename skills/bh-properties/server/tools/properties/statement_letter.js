'use strict';
const { tool } = require('../../lib/api');
const { number } = require('../schema');

module.exports = tool('statement_letter', 'GET', '/statements/:ref/letter',
  'The letter of a statement (NK-…): released versions with SHA-256, chosen attachments and proposed ones. The PDF itself is opened and released in the app by the person.',
  { number }, ['number']);
