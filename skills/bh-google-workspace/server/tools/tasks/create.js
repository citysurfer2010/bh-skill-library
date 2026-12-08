'use strict';
const { ok, err } = require('../../lib/gapi.js');
const { call, listId, plain, badDue, due, ddmmyyyy } = require('../../lib/tasks.js');

module.exports = {
  name: 'tasks.create',
  description: 'Creates a Google task (to-do), shown in Google Calendar and the Google Tasks app. due is a date only (YYYY-MM-DD); for a reminder at a time of day create a calendar event with remindMinutes instead.',
  inputSchema: { type: 'object', required: ['title'], properties: {
    title: { type: 'string' },
    notes: { type: 'string' },
    due: { type: 'string', description: 'YYYY-MM-DD' },
    listId: { type: 'string', description: 'Default "@default"' },
  } },
  handler: async ({ title, notes, due: day, listId: id } = {}) => {
    if (!String(title || '').trim()) return err('title fehlt.');
    const bad = badDue(day); if (bad) return err(bad);
    const r = await call('tasks.create', 'POST', `/lists/${listId(id)}/tasks`, { title: String(title).trim().slice(0, 1024), ...(notes ? { notes: String(notes).slice(0, 8000) } : {}), ...(day ? { due: due(day) } : {}) });
    if (r.error) return r.error;
    const t = plain(r.data);
    return ok(`Aufgabe angelegt: ${t.title}${t.due ? `, fällig ${ddmmyyyy(t.due)}` : ''}\nID: ${t.id}${t.link ? `\nLink: ${t.link}` : ''}`);
  },
};
