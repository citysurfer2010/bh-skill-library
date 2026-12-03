'use strict';
const { apiErr, err, gapiJSON, ok } = require('../../lib/gapi.js');
const { formatThread } = require('../../lib/gmail-thread.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';

module.exports = { name: 'gmail.thread', description: 'Reads a whole mail conversation in one call (newest first, quoted text removed, attachments listed). Use this instead of reading single messages.', inputSchema: { type: 'object', properties: { threadId: { type: 'string', description: 'Thread id from gmail.search' }, messageId: { type: 'string', description: 'Any message id of the conversation, if the thread id is unknown' }, query: { type: 'string', description: 'Or a Gmail search: opens the conversation of the newest hit' } } },
  handler: async ({ threadId, messageId, query }) => {
  let id = threadId;
  if (!id && messageId) {
    const m = await gapiJSON('GET', `${USERS}/messages/${encodeURIComponent(messageId)}?format=minimal`);
    if (m.status !== 200) return apiErr('gmail.thread', m.status, m.data);
    id = m.data.threadId;
  }
  if (!id && query) {
    const s = await gapiJSON('GET', `${USERS}/messages?q=${encodeURIComponent(query)}&maxResults=1`);
    if (s.status !== 200) return apiErr('gmail.thread', s.status, s.data);
    id = s.data.messages?.[0]?.threadId;
    if (!id) return ok('Keine Nachrichten gefunden.');
  }
  if (!id) return err('threadId, messageId oder query angeben');
  const r = await gapiJSON('GET', `${USERS}/threads/${encodeURIComponent(id)}?format=full`);
  if (r.status !== 200) return apiErr('gmail.thread', r.status, r.data);
  return ok(formatThread(r.data));},
};
