'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('changeAction', 'PATCH', '/cases/:ref/tasks/:task', 'Change, finish (done true), reopen (done false) or remove a stored action (id in tasks of get).',
  { number, action: { type: 'integer', description: 'id of the action' }, title: str(), detail: str(), due_on: str('YYYY-MM-DD or empty'), done: { type: 'boolean' }, remove: { type: 'boolean' } }, ['number', 'action']);
