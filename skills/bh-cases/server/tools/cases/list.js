'use strict';
const { tool } = require('../../lib/api');
const { str, oneOf } = require('../schema');

const base = tool('list', 'GET', '/cases', 'Cases on the board, short form, at most "limit" (default 30); "shown" says how many of all. For "what is open or overdue?". Details: get.', {
  q: str('search words'),
  who: oneOf(['me', 'zottel', 'agent', 'person', 'external']),
  due: oneOf(['overdue', 'week']),
  type: str('type key'),
  subtype: str('type:subtype'),
  unit: str('flat key'),
  top: oneOf(['1'], 'main cases only'),
  phase: str('open,in_progress,waiting,done,cancelled'),
  limit: { type: 'integer' },
});

/** What is needed to answer and to change; empty values are left out to keep the result small. */
const short = (c) => Object.fromEntries(Object.entries({
  number: c.number, title: c.title, type: c.type_label, status: c.status_label, assignee: c.assignee, due_on: c.due_on,
  priority: c.priority === 'high' || c.priority === 'urgent' ? c.priority : '', next_step: c.next_step, waiting_for: c.waiting_for,
  parent: c.parent?.number, version: c.version,
}).filter(([, v]) => v));

module.exports = {
  ...base,
  handler: async (args) => {
    const out = JSON.parse((await base.handler({ limit: 30, ...args })).content[0].text);
    return { content: [{ type: 'text', text: JSON.stringify({ shown: `${out.items.length} von ${out.total}`, items: out.items.map(short) }) }] };
  },
};
