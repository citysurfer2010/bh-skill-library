'use strict';
/**
 * The one way a file of a mail reaches the DMS (lib/mail-documents.js): the mail as google_gmail_get gives it, the attachments
 * fetched one by one (base64, not kept), the key of each file and the call. Finance is never the DMS's business for mail documents.
 */
const crypto = require('crypto');
const gateway = require('./gateway');
const dms = require('./dms-client');

const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/tiff', 'image/webp', 'image/heic', 'image/heif']);
const BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', ics: 'text/calendar', vcf: 'text/vcard' };
const ATTACHMENT = /^- (.+?) \(([^,()]*), (\d+) Bytes\) attachmentId: (\S+)\s*$/gm;

/** All attachments of the list at the end of google_gmail_get → [{ name, mime, size, id }]; a vague type is decided by the file ending. */
function attachmentsOf(mailText) {
  const text = String(mailText || ''); const at = text.lastIndexOf('\nAnhänge (');
  const list = at >= 0 ? text.slice(at) : text; // the body before it may quote anything
  return [...list.matchAll(ATTACHMENT)].map((m) => {
    const declared = m[2].toLowerCase(); const ext = BY_EXT[(/\.(\w+)$/.exec(m[1]) || [])[1]?.toLowerCase()];
    return { name: m[1], mime: TYPES.has(declared) ? declared : ext || declared, size: Number(m[3]), id: m[4] };
  });
}

/** → { from, subject, body, attachments, announced } of the text of google_gmail_get; announced = the count Gmail names. */
async function read(email, messageId) {
  const text = String(await gateway.callTool(email, 'google_gmail_get', { messageId, format: 'full' }));
  const gap = text.indexOf('\n\n'); const head = gap < 0 ? text : text.slice(0, gap);
  const header = (name) => (new RegExp(`^${name}: (.*)$`, 'm').exec(head) || [])[1]?.trim() || '';
  const at = text.lastIndexOf('\nAnhänge (');
  return { from: header('Von'), subject: header('Betreff'), body: gap < 0 ? '' : text.slice(gap + 2, at > gap ? at : undefined).trim(), attachments: attachmentsOf(text), announced: Number(/^\nAnhänge \((\d+)\):/.exec(at < 0 ? '' : text.slice(at))?.[1] || 0) };
}

/** The attachment of a fresh read that is the remembered one: Gmail's ids are not stable, name, size and order are. */
const find = (attachments, part) => attachments.filter((a) => a.name === part.name && a.size === part.size)[part.nth || 0];

async function download(email, messageId, attachmentId) {
  const raw = JSON.parse(await gateway.callTool(email, 'google_gmail_downloadAttachment', { messageId, attachmentId }));
  return Buffer.from(raw.base64, 'base64');
}

/** The mail itself as PDF → { name, bytes } */
async function mailPdf(email, messageId) {
  const raw = JSON.parse(await gateway.callTool(email, 'google_gmail_messagePdf', { messageId }));
  if (!raw.base64) throw new Error('Die Mail ließ sich nicht als PDF ziehen');
  return { name: raw.filename || 'E-Mail.pdf', bytes: Buffer.from(raw.base64, 'base64') };
}

const hex16 = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);
/** The key of an attachment: gmail:<message>:<first 16 hex of sha256 of the content>. The DMS checks the same form. */
const refOf = (messageId, bytes) => `gmail:${messageId}:${hex16(bytes)}`;
/** The key of the mail itself: its PDF export is not the same twice, so it is made from the message id. */
const wholeRef = (messageId) => `gmail:${messageId}:${hex16(`mail:${messageId}`)}`;

/** Gmail answers 404 for a mail that was deleted. */
const isGone = (e) => /Fehler 404|Requested entity was not found/i.test(String(e?.message));

const mailUrl = (email, id) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${id}`;

/** file = { name, mime, bytes } → { number, status, duplicate }; throws { status } (409 = no inbox folder or a run in progress) */
const hand = (email, role, { file, ref, mail, paymentId, whole }) => dms.hand(email, role, {
  file: { name: file.name, mime: file.mime, base64: file.bytes.toString('base64') }, source_ref: ref,
  mail: { ...mail, ...(whole ? { whole: true } : {}) }, ...(paymentId ? { payment_id: paymentId } : {}),
});

module.exports = { isGone, attachmentsOf, read, find, download, mailPdf, refOf, wholeRef, mailUrl, hand, TYPES, MAX_BYTES };
