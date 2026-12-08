'use strict';
const { apiErr, err, gapiJSON, ok } = require('../../lib/gapi.js');
const { sign, SIGNATURE_PARAM } = require('../../lib/gmail-signature.js');
const { encodeEmail, encodeEmailWithAttachments } = require('../../lib/gmail-helpers.js');
const { filesOf, ATTACHMENT } = require('../../lib/gmail-files.js');
const { replyTo: replyContext } = require('../../lib/gmail-reply.js');

module.exports = { name: 'gmail.createDraft', description: 'Creates an email draft, also as a reply inside a conversation (replyToMessageId). Set html:true to render the body as text/html (otherwise plain text).', inputSchema: { type: 'object', properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, cc: { type: 'string' }, bcc: { type: 'string' }, replyToMessageId: { type: 'string', description: 'Message id of the mail this answers: puts the mail into that conversation and quotes it. Always set it for replies; take to and subject (with Re:) from that mail.' }, attachments: { type: 'array', description: 'Files to attach: [{ filename, mimeType, content (base64) | localPath | driveFileId }]', items: ATTACHMENT }, html: { type: 'boolean', description: 'If true, Content-Type is set to text/html; otherwise text/plain.' }, signature: SIGNATURE_PARAM }, required: ['to', 'subject', 'body'] },
  handler: async ({ to, subject, body: unsigned, cc, bcc, html, replyToMessageId, attachments, signature }) => {
  const body = await sign(unsigned, html, signature);
  let files;
  try { files = await filesOf(attachments); } catch (e) { return err(e.message); }
  const contentType = html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  const hdrs = { To: to, Subject: subject, 'Content-Type': contentType, 'MIME-Version': '1.0' };
  if (cc) hdrs.Cc = cc;
  if (bcc) hdrs.Bcc = bcc;
  const reply = replyToMessageId ? await replyContext(replyToMessageId, body, html) : null;
  if (reply?.status) return apiErr('gmail.createDraft', reply.status, reply.data);
  const all = { ...hdrs, ...reply?.headers };
  const text = reply ? reply.body : body;
  const raw = files.length ? encodeEmailWithAttachments(Object.fromEntries(Object.entries(all).filter(([k]) => !/^(content-type|mime-version)$/i.test(k))), text, files, contentType) : encodeEmail(all, text);
  const r = await gapiJSON('POST', 'https://gmail.googleapis.com/gmail/v1/users/me/drafts', { message: { raw, ...(reply ? { threadId: reply.threadId } : {}) } });
  if (r.status !== 200) return apiErr('gmail.createDraft', r.status, r.data);
  return ok(`Entwurf erstellt. ID: ${r.data.id}`);},
};
