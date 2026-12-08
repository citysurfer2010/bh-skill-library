'use strict';
const { apiErr, err, gapiJSON, ok } = require('../../lib/gapi.js');
const { sign, SIGNATURE_PARAM } = require('../../lib/gmail-signature.js');
const { encodeEmail, encodeEmailWithAttachments, listAttachments } = require('../../lib/gmail-helpers.js');
const { filesOf, ATTACHMENT } = require('../../lib/gmail-files.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Replaces text, addresses and attachments of a stored draft. It stays in its conversation; kept attachments are copied over. */
module.exports = { name: 'gmail.updateDraft', description: 'Changes a stored email draft: addresses, subject, text and attachments. keepAttachments = indexes from gmail.getDraft that stay; attachments = new files. The draft stays in its conversation.',
  inputSchema: { type: 'object', required: ['draftId', 'to', 'subject', 'body'], properties: {
    draftId: { type: 'string' }, to: { type: 'string' }, cc: { type: 'string' }, bcc: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' },
    html: { type: 'boolean', description: 'Body is HTML' }, signature: SIGNATURE_PARAM,
    keepAttachments: { type: 'array', items: { type: 'number' }, description: 'Indexes of the existing attachments to keep (default: all)' },
    attachments: { type: 'array', description: 'New files: [{ filename, mimeType, content (base64) | localPath | driveFileId }]', items: ATTACHMENT },
  } },
  handler: async ({ draftId, to, cc, bcc, subject, body: unsigned, html, keepAttachments, attachments, signature }) => {
  const body = await sign(unsigned, html, signature);
  const d = await gapiJSON('GET', `${USERS}/drafts/${encodeURIComponent(draftId)}?format=full`);
  if (d.status !== 200) return apiErr('gmail.updateDraft', d.status, d.data);
  const msg = d.data.message; const h = {};
  for (const x of msg.payload?.headers || []) h[x.name.toLowerCase()] = x.value;
  let files;
  try { files = await filesOf(attachments); } catch (e) { return err(e.message); }
  const old = listAttachments(msg.payload).filter((a, i) => !Array.isArray(keepAttachments) || keepAttachments.includes(i));
  for (const a of old) {
    const r = await gapiJSON('GET', `${USERS}/messages/${msg.id}/attachments/${a.attachmentId}`);
    if (r.status !== 200) return apiErr('gmail.updateDraft', r.status, r.data);
    files.unshift({ filename: a.filename, mimeType: a.mimeType, content: Buffer.from(r.data.data, 'base64url').toString('base64') });
  }
  const hdrs = { To: to, Subject: subject, ...(cc ? { Cc: cc } : {}), ...(bcc ? { Bcc: bcc } : {}), ...(h['in-reply-to'] ? { 'In-Reply-To': h['in-reply-to'], References: h.references || h['in-reply-to'] } : {}) };
  const type = html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  const raw = files.length ? encodeEmailWithAttachments(hdrs, body, files, type) : encodeEmail({ ...hdrs, 'Content-Type': type, 'MIME-Version': '1.0' }, body);
  const r = await gapiJSON('PUT', `${USERS}/drafts/${encodeURIComponent(draftId)}`, { id: draftId, message: { raw, threadId: msg.threadId } });
  if (r.status !== 200) return apiErr('gmail.updateDraft', r.status, r.data);
  return ok(`Entwurf geändert. ID: ${r.data.id}`);},
};
