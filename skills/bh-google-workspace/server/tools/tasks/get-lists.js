'use strict';
const { ok } = require('../../lib/gapi.js');
const { call } = require('../../lib/tasks.js');

module.exports = {
  name: 'tasks.getLists',
  description: 'Lists the Google task lists (id and title). Most people only use the default list "@default".',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const r = await call('tasks.getLists', 'GET', '/users/@me/lists?maxResults=100');
    if (r.error) return r.error;
    const items = r.data.items || [];
    return ok(items.length ? items.map((l) => `- ${l.title} [ID ${l.id}]`).join('\n') : 'Keine Aufgabenlisten.');
  },
};
