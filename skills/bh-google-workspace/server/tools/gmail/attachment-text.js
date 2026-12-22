'use strict';
const { apiErr, err, gapiJSON, ok } = require('../../lib/gapi.js');
const { listAttachments } = require('../../lib/gmail-helpers.js');
const { fileText } = require('../../lib/file-text.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TOTAL = 14_000;
const MAX_FILES = 6;
const MAX_BYTES = 25_000_000;
// A call must end before the gateway gives up, a partial result beats none.
const BUDGET_MS = 80_000;

async function readOne(messageId, a) {
  if (a.size > MAX_BYTES) return 'Zu groß, nicht gelesen.';
  const r = await gapiJSON('GET', `${USERS}/messages/${encodeURIComponent(messageId)}/attachments/${a.attachmentId}`);
  if (r.status !== 200 || !r.data?.data) return `Nicht lesbar (Status ${r.status}).`;
  try {
    const { text, how, nextPage, unread } = await fileText(Buffer.from(r.data.data, 'base64url'), { name: a.filename, mime: a.mimeType });
    return text ? `(${how}${nextPage ? `, Seiten ab ${nextPage} nicht gelesen` : ''}${unread ? `, Seite ${unread.join(', ')} nicht gelesen` : ''})\n${text}` : 'Kein Text gefunden.';
  } catch (e) { return `Nicht lesbar: ${e.message}`; }
}

module.exports = { name: 'gmail.attachmentText', description: 'Reads the text inside the attachments of a mail: PDF (scans with OCR), images, Word, Excel, text. Without filename all attachments are read.', inputSchema: { type: 'object', properties: { messageId: { type: 'string', description: 'Message id from gmail.thread, gmail.get or gmail.search' }, filename: { type: 'string', description: 'Only this attachment (part of the name is enough)' }, offset: { type: 'integer', description: 'Continue a long text at this character' } }, required: ['messageId'] },
  handler: async ({ messageId, filename, offset }) => {
  const m = await gapiJSON('GET', `${USERS}/messages/${encodeURIComponent(messageId)}?format=full`);
  if (m.status !== 200) return apiErr('gmail.attachmentText', m.status, m.data);
  const all = listAttachments(m.data.payload);
  if (!all.length) return ok('Diese Mail hat keine Anhänge.');
  const wanted = String(filename || '').normalize('NFC').toLowerCase();
  const hits = all.filter((a) => a.filename.normalize('NFC').toLowerCase().includes(wanted));
  if (!hits.length) return err(`Kein Anhang mit diesem Namen. Vorhanden: ${all.map((a) => a.filename).join(', ')}`);
  const files = hits.slice(0, MAX_FILES); const share = Math.floor(TOTAL / files.length); const from = Math.max(0, Number(offset) || 0);
  const until = Date.now() + BUDGET_MS; const parts = [];
  for (const a of files) {
    if (parts.length && Date.now() > until) { parts.push(`## ${a.filename}\nNoch nicht gelesen, bitte einzeln mit filename abrufen.`); continue; }
    const text = await readOne(messageId, a);
    const cut = text.slice(from, from + share);
    parts.push(`## ${a.filename}\n${cut}${from + share < text.length ? `\n[gekürzt, weiter mit filename und offset ${from + share}]` : ''}`);
  }
  if (hits.length > files.length) parts.push(`Nicht gelesen: ${hits.slice(MAX_FILES).map((a) => a.filename).join(', ')}`);
  return ok(parts.join('\n\n'));},
};
