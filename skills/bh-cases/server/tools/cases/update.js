'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, assignee, editable } = require('../schema');

module.exports = tool('update', 'PATCH', '/cases/:ref', 'Change a case. Read it first and pass its version.', {
  number,
  version: { type: 'integer' },
  status: str('status key of the type'),
  assignee_kind: assignee,
  ...editable,
  close_reason: str('to cancel/close early'),
  close_children: { type: 'boolean', description: 'only if the person agreed' },
  keep_open_children: { type: 'boolean', description: 'open objections stay open' },
  reopen: { type: 'boolean', description: 'status before closing' },
  phase: oneOf(['open', 'in_progress', 'waiting', 'done'], 'if one status'),
  type: str(),
  parent: str('main case, "" detaches'),
}, ['number', 'version']);
