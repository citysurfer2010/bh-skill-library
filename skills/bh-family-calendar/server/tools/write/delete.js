'use strict';
const { deleteEvent } = require('../../lib/change.js');
module.exports = { name: 'delete_event', description: 'Deletes an event of the Family calendar (id from familycal_events). summary must be its exact title. Guests are told by email. Series cannot be deleted.',
  inputSchema: { type: 'object', required: ['eventId', 'summary'], properties: { eventId: { type: 'string' }, summary: { type: 'string', description: 'Exact title of the event' } } },
  handler: async (args) => { try { return { content: [{ type: 'text', text: JSON.stringify(await deleteEvent(args)) }] }; } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; } } };
