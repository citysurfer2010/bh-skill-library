'use strict';
const { ok, err } = require('../../lib/gapi.js');
const { call, listId, plain, badDue, due, ddmmyyyy } = require('../../lib/tasks.js');

module.exports = {
  name: 'tasks.update',
  description: 'Changes a Google task: title, notes, due date (YYYY-MM-DD, "" removes it) or done (true marks it completed, false reopens it).',
  inputSchema: { type: 'object', required: ['taskId'], properties: {
    taskId: { type: 'string' }, listId: { type: 'string' },
    title: { type: 'string' }, notes: { type: 'string' }, due: { type: 'string' }, done: { type: 'boolean' },
  } },
  handler: async ({ taskId, listId: id, title, notes, due: day, done } = {}) => {
    if (!taskId) return err('taskId fehlt.');
    const bad = badDue(day); if (bad) return err(bad);
    const patch = {};
    if (title !== undefined) patch.title = String(title).slice(0, 1024);
    if (notes !== undefined) patch.notes = String(notes).slice(0, 8000);
    if (day !== undefined) patch.due = day ? due(day) : null;
    if (done !== undefined) Object.assign(patch, done ? { status: 'completed' } : { status: 'needsAction', completed: null });
    if (!Object.keys(patch).length) return err('Nichts zu ändern.');
    const r = await call('tasks.update', 'PATCH', `/lists/${listId(id)}/tasks/${encodeURIComponent(taskId)}`, patch);
    if (r.error) return r.error;
    const t = plain(r.data);
    return ok(`Aufgabe ${t.done ? 'erledigt' : 'geändert'}: ${t.title}${t.due ? `, fällig ${ddmmyyyy(t.due)}` : ''}`);
  },
};
