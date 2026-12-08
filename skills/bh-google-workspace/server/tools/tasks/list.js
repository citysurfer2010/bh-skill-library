'use strict';
const { ok, okJson } = require('../../lib/gapi.js');
const { call, listId, plain, line, badDue, due } = require('../../lib/tasks.js');

module.exports = {
  name: 'tasks.list',
  description: 'Lists Google tasks (to-dos) of a list, open ones by default, sorted by due date. dueMax = only tasks due on or before this day (YYYY-MM-DD).',
  inputSchema: { type: 'object', properties: {
    listId: { type: 'string', description: 'Task list id, default "@default"' },
    showCompleted: { type: 'boolean', description: 'Also completed tasks (default false)' },
    dueMax: { type: 'string', description: 'YYYY-MM-DD' },
    format: { type: 'string', enum: ['text', 'json'] },
  } },
  handler: async ({ listId: id, showCompleted = false, dueMax, format = 'text' } = {}) => {
    const bad = badDue(dueMax); if (bad) return require('../../lib/gapi.js').err(bad);
    const q = new URLSearchParams({ maxResults: '100', showCompleted: String(!!showCompleted), showHidden: String(!!showCompleted) });
    if (dueMax) q.set('dueMax', due(dueMax).replace('T00:00:00.000Z', 'T23:59:59.000Z'));
    const r = await call('tasks.list', 'GET', `/lists/${listId(id)}/tasks?${q}`);
    if (r.error) return r.error;
    const tasks = (r.data.items || []).map(plain).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    if (format === 'json') return okJson(tasks);
    return ok(tasks.length ? `${tasks.length} Aufgabe(n):\n${tasks.map(line).join('\n')}` : 'Keine offenen Aufgaben.');
  },
};
