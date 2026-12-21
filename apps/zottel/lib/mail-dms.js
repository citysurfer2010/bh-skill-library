'use strict';
/**
 * The attachments of an invoice mail also go to the DMS (21.12.2026): PDFs and photos, each as a document of its own with the mail
 * (subject, sender, link). Finance has the mail already (lib/invoices.js), so the DMS is told not to hand it over again.
 * One marker per attachment, so a mail with two files is not done twice and a failing one does not block the other.
 * The files are fetched from Gmail one by one (google_gmail_downloadAttachment, base64) and not kept.
 */
const crypto = require('crypto');
const gateway = require('./gateway');
const dms = require('./dms-client');

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 6;
const TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/heif']);
const BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif' };
const ATTACHMENT = /^- (.+?) \(([^,()]*), (\d+) Bytes\) attachmentId: (\S+)\s*$/gm;

/** "- name (mime, 123 Bytes) attachmentId: ID" lines of google_gmail_get → [{ name, mime, size, id }] that the DMS takes */
function attachmentsOf(mailText) {
  const out = [];
  for (const m of String(mailText || '').matchAll(ATTACHMENT)) {
    const mime = TYPES.has(m[2].toLowerCase()) ? m[2].toLowerCase() : BY_EXT[(/\.(\w+)$/.exec(m[1]) || [])[1]?.toLowerCase()];
    if (mime && TYPES.has(mime) && Number(m[3]) <= MAX_BYTES) out.push({ name: m[1], mime, size: Number(m[3]), id: m[4] });
  }
  return out.slice(0, MAX_FILES);
}

/** The key of an attachment: gmail:<message>:<first 16 hex of sha256 of the content>. The attachment id of Gmail is not stable, the content is; the DMS checks the same form. */
const refOf = (messageId, bytes) => `gmail:${messageId}:${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;

/**
 * m = { id, from, subject }. text = the mail as google_gmail_get gave it (else fetched). store = { skip(ref), mark(ref, outcome) } (what was handled).
 * budget = { files, until }: at most so many downloads and until that time in one run, the rest waits for the next.
 * → { sent, duplicate, failed, waiting, noInbox, complete }; complete = every attachment is handled for good (or tried too often).
 * A 409 of the DMS (no inbox folder yet, a run in progress) is no failure: nothing is marked, the next run tries again (noInbox: the caller waits a day).
 */
async function hand(email, role, m, { paymentId, mailUrl, text, store, budget }) {
  const files = attachmentsOf(text ?? await gateway.callTool(email, 'google_gmail_get', { messageId: m.id, format: 'full' }));
  const r = { sent: 0, duplicate: 0, failed: 0, waiting: 0, noInbox: false, complete: true, files: files.length };
  for (const a of files) {
    if (budget.files <= 0 || Date.now() > budget.until) { r.complete = false; continue; }
    budget.files -= 1;
    let ref = null;
    try {
      const raw = JSON.parse(await gateway.callTool(email, 'google_gmail_downloadAttachment', { messageId: m.id, attachmentId: a.id }));
      ref = refOf(m.id, Buffer.from(raw.base64, 'base64'));
      if (store.skip(ref)) { budget.files += 1; continue; } // handled before: nothing to send
      const out = await dms.hand(email, role, { file: { name: a.name, mime: a.mime, base64: raw.base64 }, source_ref: ref, mail: { subject: m.subject, from: m.from, url: mailUrl }, ...(paymentId ? { payment_id: paymentId } : {}) });
      r[out.duplicate ? 'duplicate' : 'sent'] += 1; store.mark(ref, out.duplicate ? 'duplicate' : 'sent');
    } catch (e) {
      r.complete = false;
      if (e.status === 409) { r.waiting += 1; r.noInbox = /Eingangsordner/.test(e.message); break; } // the other files would get the same answer
      r.failed += 1; if (ref) store.mark(ref, 'error'); r.problem = e.message; // without the content there is no key to mark (the download failed): tried again next run
    }
  }
  return r;
}

module.exports = { hand, attachmentsOf, refOf };
