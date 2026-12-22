'use strict';
const { filesOf, ATTACHMENT } = require('../../lib/gmail-files.js');
const { apiErr, err, gapiJSON, ok } = require('../../lib/gapi.js');
const { sign, SIGNATURE_PARAM } = require('../../lib/gmail-signature.js');
const { replyTo: replyContext } = require('../../lib/gmail-reply.js');
const { encodeEmail, encodeEmailWithAttachments } = require('../../lib/gmail-helpers.js');

const SEND = 'gmail/v1/users/me/messages/send';
// Above this size the JSON body with `raw` is refused: the message then goes to the upload endpoint as it is (22.12.2026).
const UPLOAD_FROM = 3 * 1024 * 1024;

/** raw = the message as base64url; a thread id needs the multipart form of the upload. */
function deliver(raw, threadId) {
  const message = Buffer.from(raw, 'base64url');
  if (message.length <= UPLOAD_FROM) return gapiJSON('POST', `https://gmail.googleapis.com/${SEND}`, threadId ? { raw, threadId } : { raw });
  const url = `https://gmail.googleapis.com/upload/${SEND}?uploadType=`;
  if (!threadId) return gapiJSON('POST', `${url}media`, message, { 'Content-Type': 'message/rfc822' });
  const boundary = `bh-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ threadId })}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`), message, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return gapiJSON('POST', `${url}multipart`, body, { 'Content-Type': `multipart/related; boundary="${boundary}"` });
}

module.exports = { name: 'gmail.send', description: 'Sends an email. Set html:true to render the body as text/html (otherwise plain text).', inputSchema: { type: 'object', properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, cc: { type: 'string' }, bcc: { type: 'string' }, replyTo: { type: 'string' }, replyToMessageId: { type: 'string', description: 'Message id of the mail this answers: puts the mail into that conversation and quotes it. Always set it for replies; take to and subject (with Re:) from that mail.' }, threadId: { type: 'string', description: 'Reply in this thread; In-Reply-To/References are set from its last message.' }, attachments: { type: 'array', description: 'Files to attach: [{ filename, mimeType, content (base64) | localPath | driveFileId }]', items: ATTACHMENT }, html: { type: 'boolean', description: 'If true, Content-Type is set to text/html; otherwise text/plain.' }, signature: SIGNATURE_PARAM }, required: ['to', 'subject', 'body'] },
  handler: async ({ to, subject, body: unsigned, cc, bcc, replyTo, replyToMessageId, threadId: givenThread, html, attachments, signature }) => {
  const text = await sign(unsigned, html, signature);
  const contentType = html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  const hdrs = { To: to, Subject: subject, 'Content-Type': contentType, 'MIME-Version': '1.0' };
  if (cc) hdrs.Cc = cc;
  if (bcc) hdrs.Bcc = bcc;
  if (replyTo) hdrs['Reply-To'] = replyTo;
  const reply = replyToMessageId ? await replyContext(replyToMessageId, text, html) : null;
  if (reply?.status) return apiErr('gmail.send', reply.status, reply.data);
  const body = reply ? reply.body : text;
  const threadId = reply ? reply.threadId : givenThread;
  if (reply) Object.assign(hdrs, reply.headers);
  else if (threadId) { // threading for the recipient needs the Message-ID of the mail answered
    const th = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=Message-Id`);
    const last = th.status === 200 ? (th.data.messages || []).at(-1) : null;
    const mid = (last?.payload?.headers || []).find((h) => /^message-id$/i.test(h.name))?.value;
    if (mid) { hdrs['In-Reply-To'] = mid; hdrs.References = mid; }
  }
  let files;
  try { files = await filesOf(attachments); } catch (e) { return err(e.message); }
  if (files.some((f) => !f.content)) return apiErr('gmail.send', 400, { error: 'Anhang ohne Inhalt' });
  const raw = files.length ? encodeEmailWithAttachments({ To: hdrs.To, Subject: hdrs.Subject, ...(hdrs.Cc ? { Cc: hdrs.Cc } : {}), ...(hdrs.Bcc ? { Bcc: hdrs.Bcc } : {}), ...(hdrs['Reply-To'] ? { 'Reply-To': hdrs['Reply-To'] } : {}), ...(hdrs['In-Reply-To'] ? { 'In-Reply-To': hdrs['In-Reply-To'], References: hdrs.References } : {}) }, body, files, contentType) : encodeEmail(hdrs, body);
  const r = await deliver(raw, threadId);
  if (r.status !== 200) return apiErr('gmail.send', r.status, r.data);
  return ok(`E-Mail gesendet. ID: ${r.data.id}, Thread: ${r.data.threadId}`);},
};
