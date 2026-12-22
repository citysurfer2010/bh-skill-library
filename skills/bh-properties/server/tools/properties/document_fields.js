'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('document_fields', 'GET', '/agreements/:ref/document-fields',
  'What a template asks for at a tenancy: fields with an empty value are not recorded and have to be given to document_create.', { number, template: str('Name or part of the name.') }, ['number', 'template']);
