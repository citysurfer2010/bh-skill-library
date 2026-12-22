'use strict';
const { tool } = require('../../lib/api');
const { str, assignee, editable } = require('../schema');

module.exports = tool('create', 'POST', '/cases', 'Create a case on the board (internal, nothing is sent). A yearly statement run needs no title, only topic (the year).', {
  type: str('type key (see types)'),
  assignee_kind: assignee,
  ...editable,
  status: str('start status'),
  checklist: { type: 'boolean', description: 'false: no template steps' },
  links: { type: 'array', items: { type: 'object' }, description: '[{kind, ref, label}]' },
  external_key: str('unique key against duplicates'),
}, ['type', 'assignee_kind']);
