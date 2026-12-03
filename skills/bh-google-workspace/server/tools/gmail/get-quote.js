'use strict';
const { apiErr, gapiJSON, ok } = require('../../lib/gapi.js');
const { contextOf } = require('../../lib/gmail-reply.js');

module.exports = { name: 'gmail.getQuote', description: 'The quoted part a reply to this mail will carry (preview in apps), as JSON.', inputSchema: { type: 'object', properties: { messageId: { type: 'string' } }, required: ['messageId'] },
  handler: async ({ messageId }) => {
  const r = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`);
  if (r.status !== 200) return apiErr('gmail.getQuote', r.status, r.data);
  const { intro, quoted } = contextOf(r.data);
  return ok(JSON.stringify({ intro, quoted }));},
};
