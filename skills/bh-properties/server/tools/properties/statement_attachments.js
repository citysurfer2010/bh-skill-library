'use strict';
const { tool } = require('../../lib/api');
const { number, list } = require('../schema');

module.exports = tool('statement_attachments', 'POST', '/statements/:ref/attachments',
  'Set the attachments of the letter of a statement (NK-…), in order; replaces the list. Each: { document_ref: D000001, pages: "1, 11-16", label }. The person has to check the pages for data of other owners.',
  { number, attachments: list('Attachments in the order of the letter; empty list removes all.') }, ['number', 'attachments']);
