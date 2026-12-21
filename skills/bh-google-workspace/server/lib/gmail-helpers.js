/**
 * Gmail payload helpers: Base64URL decoding, body extraction, message formatter,
 * RFC822 encoding for send/draft.
 */
'use strict';

function decodeBase64Url(s) {
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function extractBody(payload) {
  if (!payload) return '';
  if (payload.body?.data) return decodeBase64Url(payload.body.data);
  if (payload.parts) {
    for (const p of payload.parts) {
      const t = extractBody(p);
      if (t) return t;
    }
  }
  return '';
}

function formatMessage(msg) {
  const hdrs = {};
  for (const h of (msg.payload?.headers || [])) hdrs[h.name.toLowerCase()] = h.value;
  const body = extractBody(msg.payload);
  const att = listAttachments(msg.payload);
  const attText = att.length ? `\n\nAnhänge (${att.length}):\n${att.map((x) => `- ${x.filename} (${x.mimeType}, ${x.size} Bytes) attachmentId: ${x.attachmentId}`).join('\n')}` : '';
  return `ID: ${msg.id}\nVon: ${hdrs.from || '?'}\nAn: ${hdrs.to || '?'}\nBetreff: ${hdrs.subject || '(kein Betreff)'}\nDatum: ${hdrs.date || '?'}\nSnippet: ${msg.snippet || ''}\n\n${body.substring(0, 2000)}${attText}`;
}

// Attachments of a message with their ids, so gmail.downloadAttachment can fetch them (23.11.2026: get showed none).
// Parts without a file name count too when they are a PDF or TIFF or sent as attachment (21.12.2026: they got lost without a trace);
// unnamed embedded pictures and message texts that Gmail keeps as attachments do not.
const UNNAMED = { 'application/pdf': 'pdf', 'image/tiff': 'tif' };
const OTHER = { 'image/jpeg': 'jpg', 'image/png': 'png', 'message/rfc822': 'eml', 'text/plain': 'txt', 'text/calendar': 'ics' };
function isUnnamedAttachment(part) {
  if (part.filename || !part.body?.attachmentId) return false;
  const disposition = (part.headers || []).find((h) => h.name.toLowerCase() === 'content-disposition')?.value || '';
  return !!UNNAMED[String(part.mimeType).toLowerCase()] || /^\s*attachment\b/i.test(disposition);
}
function listAttachments(payload) {
  const found = [];
  const walk = (part) => {
    if (!part) return;
    if (part.body?.attachmentId && (part.filename || isUnnamedAttachment(part))) found.push(part);
    for (const p of part.parts || []) walk(p);
  };
  walk(payload);
  const unnamed = found.filter((p) => !p.filename);
  return found.map((p) => {
    const mime = String(p.mimeType || '').toLowerCase();
    const number = unnamed.length > 1 ? ` ${unnamed.indexOf(p) + 1}` : '';
    return { filename: p.filename || `Anhang${number}.${UNNAMED[mime] || OTHER[mime] || 'dat'}`, mimeType: p.mimeType || '', size: p.body.size || 0, attachmentId: p.body.attachmentId };
  });
}

// RFC 2047: a raw non-ASCII header is read as Latin-1 by Gmail ("„getrennt“" became mojibake in the subject,
// Matti 30.09.2026). Encode such header values as UTF-8 base64 encoded-words; the body already declares charset=utf-8.
// Address headers are left alone (display names would need per-address encoding; ours are plain addresses).
const ADDRESS_HEADERS = new Set(['to', 'cc', 'bcc', 'reply-to', 'from']);
function encodeHeaderValue(name, value) {
  // A line break inside a header would start a new header.
  const v = String(value ?? '').replace(/[\r\n]+\s*/g, ' ');
  if (ADDRESS_HEADERS.has(String(name).toLowerCase()) || /^[\x20-\x7e]*$/.test(v)) return v;
  // encoded-words must stay short (RFC 2047: max 75 chars) — split on whole characters
  const words = [];
  let chunk = '';
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

function encodeEmail(headers, body) {
  const lines = [];
  for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${encodeHeaderValue(k, v)}`);
  lines.push('', body || '');
  return Buffer.from(lines.join('\r\n')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Mail with attachments (24.11.2026: a filled form had to go back to the sender). attachments: [{ filename, mimeType, content (base64) }].
function encodeEmailWithAttachments(headers, body, attachments, bodyType = 'text/plain; charset=utf-8') {
  const boundary = `bh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const h = { ...headers, 'MIME-Version': '1.0', 'Content-Type': `multipart/mixed; boundary="${boundary}"` };
  const lines = [];
  for (const [k, v] of Object.entries(h)) lines.push(`${k}: ${encodeHeaderValue(k, v)}`);
  lines.push('', `--${boundary}`, `Content-Type: ${bodyType}`, 'Content-Transfer-Encoding: base64', '', Buffer.from(body || '', 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'));
  for (const a of attachments) {
    const name = String(a.filename || 'anhang').replace(/["\r\n]/g, '');
    const enc = `=?UTF-8?B?${Buffer.from(name, 'utf8').toString('base64')}?=`;
    lines.push(`--${boundary}`, `Content-Type: ${a.mimeType || 'application/octet-stream'}; name="${enc}"`, `Content-Disposition: attachment; filename="${enc}"`, 'Content-Transfer-Encoding: base64', '', String(a.content || '').replace(/\s+/g, '').replace(/.{76}/g, '$&\r\n'));
  }
  lines.push(`--${boundary}--`, '');
  return Buffer.from(lines.join('\r\n')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

module.exports = { decodeBase64Url, extractBody, formatMessage, listAttachments, isUnnamedAttachment, encodeEmail, encodeEmailWithAttachments, encodeHeaderValue };
