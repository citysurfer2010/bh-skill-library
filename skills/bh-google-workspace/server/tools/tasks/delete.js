'use strict';
const { ok, err } = require('../../lib/gapi.js');
const { call, listId } = require('../../lib/tasks.js');

module.exports = {
  name: 'tasks.delete',
  description: 'Deletes a Google task. To finish a task use tasks.update with done: true instead.',
  inputSchema: { type: 'object', required: ['taskId'], properties: { taskId: { type: 'string' }, listId: { type: 'string' } } },
  handler: async ({ taskId, listId: id } = {}) => {
    if (!taskId) return err('taskId fehlt.');
    const r = await call('tasks.delete', 'DELETE', `/lists/${listId(id)}/tasks/${encodeURIComponent(taskId)}`);
    if (r.error) return r.error;
    return ok('Aufgabe gelöscht.');
  },
};
