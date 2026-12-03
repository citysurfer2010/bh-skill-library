'use strict';
const { apiErr, gapiJSON, ok } = require('../../lib/gapi.js');
const { encodeEmail } = require('../../lib/gmail-helpers.js');
const { replyTo: replyContext } = require('../../lib/gmail-reply.js');

module.exports = { name: 'gmail.createDraft', description: 'Creates an email draft, also as a reply inside a conversation (replyToMessageId). Set html:true to render the body as text/html (otherwise plain text).', inputSchema: { type: 'object', properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, cc: { type: 'string' }, bcc: { type: 'string' }, replyToMessageId: { type: 'string', description: 'Message id of the mail this answers: puts the mail into that conversation and quotes it. Always set it for replies; take to and subject (with Re:) from that mail.' }, html: { type: 'boolean', description: 'If true, Content-Type is set to text/html; otherwise text/plain.' } }, required: ['to', 'subject', 'body'] },
  handler: async ({ to, subject, body, cc, bcc, html, replyToMessageId }) => {
  const contentType = html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  const hdrs = { To: to, Subject: subject, 'Content-Type': contentType, 'MIME-Version': '1.0' };
  if (cc) hdrs.Cc = cc;
  if (bcc) hdrs.Bcc = bcc;
  const reply = replyToMessageId ? await replyContext(replyToMessageId, body, html) : null;
  if (reply?.status) return apiErr('gmail.createDraft', reply.status, reply.data);
  const raw = encodeEmail({ ...hdrs, ...reply?.headers }, reply ? reply.body : body);
  const r = await gapiJSON('POST', 'https://gmail.googleapis.com/gmail/v1/users/me/drafts', { message: { raw, ...(reply ? { threadId: reply.threadId } : {}) } });
  if (r.status !== 200) return apiErr('gmail.createDraft', r.status, r.data);
  return ok(`Entwurf erstellt. ID: ${r.data.id}`);},
};
