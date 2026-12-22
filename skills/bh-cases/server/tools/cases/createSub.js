'use strict';
const { tool } = require('../../lib/api');
const { number, str, assignee, editable } = require('../schema');

module.exports = tool('createSub', 'POST', '/cases/:ref/subcases', 'Sub case (max. 3 levels). Type, person and year come from the main case; under a yearly statement run: one per tenancy.', {
  number, title: editable.title, assignee_kind: assignee, ...editable, type: str(), status: str(), external_key: str(),
}, ['number', 'title']);
