'use strict';
/**
 * Gmail attachments and whole mails (21.12.2026): Zottel hands over what it found in the mailbox (routes/app-documents.js). The DMS has no file
 * store of its own, so the file goes into „DMS Eingang/Mail“ (never the inbox itself: the folder run does not look there and can never hand it to
 * finance), named „<key>_<name>“. The answer comes as soon as the file is in Drive; reading, splitting, classifying and filing go on in the
 * background (drop-queue.js, the same way as an upload). Channel mail, mail data on the document.
 * source_ref = gmail:<message>:<key>. Attachment: key = first 16 hex of the sha256 of the content (the attachment id of Gmail is not stable).
 * mail.whole (the PDF of the mail itself, not the same bytes each time): key = sha256 of „mail:<message>“ (mail-fields.js); it is not split.
 * The placeholder row is the state of the file and is never deleted: pending (drive_id „pending:<ref>“) → file in Drive → processed.
 * A retry finds a file that arrived although the answer got lost (name prefix) and does not upload twice. Zottel gives the mail to finance, the DMS
 * NEVER does for a mail document (mail-fields.js: finance_sent = 1 from the first write); payment_id only becomes the link „Zahlung“.
 */
const crypto = require('crypto');
const documents = require('./documents');
const intake = require('./intake');
const mailFields = require('./mail-fields');
const kinds = require('./file-kinds');
const drop = require('./drop-folders');
const queue = require('./drop-queue');
const { summary } = require('./mail-status');

const { MAIL_FOLDER } = drop;
const MAX_BYTES = 20 * 1024 * 1024;
const REF = /^gmail:([\w-]{4,64}):([0-9a-f]{16})$/; // built the same way by Zottel (lib/mail-dms.js)
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAIL_URL = /^https:\/\/mail\.google\.com\//;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const answer = (d, duplicate) => ({ ...summary(d), duplicate });

/** body → validated { name, mime, bytes, ref, mail } */
function check(body) {
  const f = body.file || {}; const mime = String(f.mime || '').toLowerCase().replace('image/heif', 'image/heic');
  const b64 = String(f.base64 || '');
  if (!/^(application\/pdf|image\/(png|jpeg|heic|webp|tiff))$/.test(mime)) throw fail('Nur PDF, JPG, PNG, HEIC, WebP oder TIFF', 415);
  if (!b64) throw fail('Die Datei ist leer');
  if (b64.length > MAX_BYTES * 1.4) throw fail('Die Datei ist größer als 20 MB', 413);
  if (!BASE64.test(b64)) throw fail('Die Datei ist kein gültiges Base64');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > MAX_BYTES) throw fail('Die Datei ist größer als 20 MB', 413);
  if (kinds.sniff(bytes)?.mime !== mime) throw fail('Der Inhalt passt nicht zum Dateityp', 415);
  const ref = String(body.source_ref || ''); const [, id, key] = REF.exec(ref) || [];
  if (!id) throw fail('source_ref: Form gmail:<Nachricht>:<16 Zeichen sha256>');
  const m = body.mail || {};
  if (m.whole === true && mime !== 'application/pdf') throw fail('mail.whole: die Mail selbst kommt als PDF', 415);
  if ((m.whole === true ? mailFields.wholeKey(id) : sha256(bytes).slice(0, 16)) !== key) throw fail('source_ref: Inhalt passt nicht zum Schlüssel');
  if (m.url && !MAIL_URL.test(String(m.url))) throw fail('mail.url: nur Links nach mail.google.com');
  const paymentId = body.payment_id == null || body.payment_id === '' ? null : String(body.payment_id);
  if (paymentId && !/^\d{1,12}$/.test(paymentId)) throw fail('payment_id: Zahlungsnummer');
  const mail = { id, part: ref, subject: text(m.subject, 200), from: text(m.from, 200), url: text(m.url, 300), paymentId, ownScan: m.own_scan === true };
  return { name: text(f.name, 150).replace(/[\\/]/g, '-') || 'Anhang', mime: String(f.mime).toLowerCase(), bytes, ref, mail };
}

/** user = { email, role } → { number, status, duplicate }; duplicate only when the attachment has a file (done or in work) */
async function ingest(user, body) {
  const { name, mime, bytes, ref, mail } = check(body);
  const w = intake.watchOf(user.email);
  if (!w?.inbox_id) throw fail('Kein Eingangsordner eingerichtet (DMS, Einstellungen)', 409);
  const known = documents.byMailPart(ref, user.email);
  if (known && !documents.isPending(known)) return answer(known, true);
  const hash = sha256(bytes); const key = ref.slice(-16);
  const same = documents.byContentKey(user.email, key) || documents.byHash(hash, user.email) || documents.byOriginKey(user.email, key); // also a part, also a placeholder still waiting for its file
  if (same && same.mail_part !== ref) { documents.addHint(same.id, `Gleicher Anhang auch in Mail ${mail.subject || mail.id}`.slice(0, 300)); return answer(same, true); }
  if (queue.isPutting(user.email, key)) throw fail('Dieser Anhang wird gerade angenommen, später nochmals', 409);
  // The placeholder comes first and stays (no await before it): it is the state of the attachment (pending, then its file, then processed)
  const ph = known || documents.create({ drive_id: `pending:${ref}`, file_name: name, mime, size_bytes: bytes.length, content_hash: hash, origin_key: key, source_ref: ref, status: 'error', problem: 'Noch nicht hochgeladen', ...mailFields.base(mail) }, user.email);
  if (known) documents.update(ph.id, { ...(mail.paymentId ? { mail_payment: mail.paymentId } : {}), ...(mail.ownScan ? { mail_own_scan: 1 } : {}) });
  return answer(await queue.putIn(user, w, { row: ph, folder: MAIL_FOLDER, key, name, bytes, mime }), false);
}

module.exports = { check, ingest, MAX_BYTES, MAIL_FOLDER };
