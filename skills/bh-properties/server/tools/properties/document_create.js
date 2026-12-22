'use strict';
const { tool } = require('../../lib/api');
const { number, str, obj } = require('../schema');

module.exports = tool('document_create', 'POST', '/agreements/:ref/documents',
  'Makes a contract or letter for a tenancy from our template: a script fills names, addresses, rent and accounts. Always use this before writing such a text yourself. Answers with the link, or with the names of missing values. Sends nothing.',
  { number, template: str('Name or part of the name, see document_templates.'), values: obj('Only what is not recorded or shall differ, by placeholder name, e.g. {"Auszug_am":"31.01.2027"}.') }, ['number', 'template']);
