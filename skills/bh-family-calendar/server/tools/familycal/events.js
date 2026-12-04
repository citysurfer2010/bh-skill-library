'use strict';
const { range } = require('../../lib/events.js');
module.exports = { name: 'events', description: 'Events of the Family calendar with id (needed to change or delete one). Recurring dates such as birthdays only with withSeries. Read-only.',
  inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead, 1 to 120 (default 30)' }, from: { type: 'string', description: 'First day as YYYY-MM-DD (default today)' }, query: { type: 'string', description: 'Only events whose title or place contains these words' }, withSeries: { type: 'boolean', description: 'Also recurring dates (marked series: true)' } } },
  handler: async (args) => { try { return { content: [{ type: 'text', text: JSON.stringify(await range(args || {})) }] }; } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; } } };
