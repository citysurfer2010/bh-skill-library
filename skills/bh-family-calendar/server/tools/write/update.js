'use strict';
const { updateEvent } = require('../../lib/change.js');
module.exports = { name: 'update_event', description: 'Changes an event of the Family calendar (id from familycal_events). Only the given fields change; attendees is the complete new guest list. Guests are told by email. Series cannot be changed.',
  inputSchema: { type: 'object', required: ['eventId'], properties: {
    eventId: { type: 'string' },
    summary: { type: 'string', description: 'New title' },
    date: { type: 'string', description: 'All-day: day as YYYY-MM-DD' },
    endDate: { type: 'string', description: 'All-day: last day, if multi-day' },
    start: { type: 'string', description: 'Start as YYYY-MM-DDThh:mm, Berlin time; without end the length stays' },
    end: { type: 'string', description: 'End as YYYY-MM-DDThh:mm' },
    location: { type: 'string' },
    description: { type: 'string' },
    attendees: { type: 'array', items: { type: 'string' }, description: 'Complete guest list (email addresses)' },
  } },
  handler: async (args) => { try { return { content: [{ type: 'text', text: JSON.stringify(await updateEvent(args)) }] }; } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; } } };
