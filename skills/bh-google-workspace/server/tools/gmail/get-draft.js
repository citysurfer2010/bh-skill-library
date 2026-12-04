'use strict';
const { apiErr, gapiJSON, ok } = require('../../lib/gapi.js');
const { decodeBase64Url, extractBody, listAttachments } = require('../../lib/gmail-helpers.js');

module.exports = { name: 'gmail.getDraft', description: 'Reads a stored email draft in full, as JSON (to, cc, bcc, subject, body, attachments).', inputSchema: { type: 'object', properties: { draftId: { type: 'string' } }, required: ['draftId'] },
  handler: async ({ draftId }) => {
  const r = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}?format=full`);
  if (r.status !== 200) return apiErr('gmail.getDraft', r.status, r.data);
  const { payload } = r.data.message; const h = {};
  for (const x of payload?.headers || []) h[x.name.toLowerCase()] = x.value;
  // The HTML part is what the recipient sees; the plain part only if there is none.
  const html = (p) => (p?.mimeType === 'text/html' && p.body?.data ? decodeBase64Url(p.body.data) : (p?.parts || []).map(html).find(Boolean));
  const body = html(payload) || extractBody(payload);
  return ok(JSON.stringify({ to: h.to || '', cc: h.cc || '', bcc: h.bcc || '', subject: h.subject || '', body, html: /<(p|div|br|table|span|html)\b/i.test(body), attachments: listAttachments(payload).map(({ filename, mimeType, size }, index) => ({ index, filename, mimeType, size })) }));},
};
