'use strict';
const { apiErr, gapiJSON, ok } = require('../../lib/gapi.js');

const MAX_HITS = 25;

module.exports = { name: 'gmail.search', description: 'Searches Gmail for messages. Shows sender, subject, date, thread id and a snippet for every hit.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Gmail search query, e.g. "in:inbox from:example@gmail.com"' }, maxResults: { type: 'number', description: 'Max. results (default: 10)' }, pageToken: { type: 'string', description: 'Next page: the token from the last line „Nächste Seite: …“ of the previous call' } }, required: ['query'] },
  handler: async ({ query, maxResults = 10, pageToken }) => {
  const limit = Math.min(Math.max(Number(maxResults) || 10, 1), MAX_HITS);
  const r = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${limit}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
  if (r.status !== 200) return apiErr('gmail.search', r.status, r.data);
  const msgs = r.data.messages || [];
  if (!msgs.length) return ok('Keine Nachrichten gefunden.');
  const details = await Promise.all(msgs.map(async m => {
    const mr = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
    if (mr.status !== 200) return `ID: ${m.id}`;
    const hdrs = {};
    for (const h of (mr.data.payload?.headers || [])) hdrs[h.name.toLowerCase()] = h.value;
    return `ID: ${m.id} | Von: ${hdrs.from || '?'} | Betreff: ${hdrs.subject || '?'} | ${hdrs.date || '?'} | Thread: ${m.threadId || mr.data.threadId || '?'}${mr.data.snippet ? `\n   ${mr.data.snippet.slice(0, 160)}` : ''}`;
  }));
  return ok(`${msgs.length} Nachricht(en) gefunden:\n\n${details.join('\n')}${r.data.nextPageToken ? `\nNächste Seite: ${r.data.nextPageToken}` : ''}`);},
};
