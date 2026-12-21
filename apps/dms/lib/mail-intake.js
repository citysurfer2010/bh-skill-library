'use strict';
/**
 * Gmail attachments (21.12.2026): Zottel hands over what it found in the mailbox (routes/app-documents.js). The DMS has no file store of its own,
 * so the file goes into „DMS Eingang/Mail“ (never the inbox itself: the folder run does not look there and can never hand it to finance), named
 * „<key>_<name>“, and is processed at once the way the folder run does it (intake.handle: read, split, classify, file). Channel mail, mail data on the document.
 * source_ref = gmail:<message>:<first 16 hex of sha256 of the content> (the attachment id of Gmail is not stable), the key is those 16 hex.
 * The placeholder row is the state of the attachment and is never deleted: pending (drive_id „pending:<ref>“) → file in Drive → processed.
 * A retry finds a file that arrived although the answer got lost (name prefix) and does not upload twice. Zottel gives the mail to finance, the DMS NEVER
 * does for a mail document (mail-fields.js: finance_sent = 1 from the first write); payment_id only becomes the link „Zahlung“. Leftovers: mail-cleanup.js.
 */
const crypto = require('crypto');
const { getDb } = require('./db');
const documents = require('./documents');
const gateway = require('./gateway');
const intake = require('./intake');
const filing = require('./filing');
const mailFields = require('./mail-fields');

const MAIL_FOLDER = 'Mail';
const FOLDER = 'application/vnd.google-apps.folder';
const MAX_BYTES = 20 * 1024 * 1024;
const MAGIC = { 'application/pdf': (b) => b.subarray(0, 4).toString('latin1') === '%PDF', 'image/png': (b) => b.subarray(0, 4).toString('hex') === '89504e47', 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
  'image/heic': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp', 'image/heif': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' };
const REF = /^gmail:([\w-]{4,64}):([0-9a-f]{16})$/; // gmail:<message>:<first 16 hex of sha256(content)>, built the same way by Zottel (lib/mail-dms.js)
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAIL_URL = /^https:\/\/mail\.google\.com\//;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const summary = (d, duplicate) => ({ number: d.number, status: d.status, duplicate, ...(d.problem ? { problem: d.problem } : {}) });
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** body → validated { name, mime, bytes, ref, mail, paymentId } */
function check(body) {
  const f = body.file || {}; const mime = String(f.mime || '').toLowerCase();
  if (!MAGIC[mime]) throw fail('Nur PDF, JPG, PNG oder HEIC', 415);
  const b64 = String(f.base64 || '');
  if (!b64) throw fail('Die Datei ist leer');
  if (b64.length > MAX_BYTES * 1.4) throw fail('Die Datei ist größer als 20 MB', 413);
  if (!BASE64.test(b64)) throw fail('Die Datei ist kein gültiges Base64');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > MAX_BYTES) throw fail('Die Datei ist größer als 20 MB', 413);
  if (!MAGIC[mime](bytes)) throw fail('Der Inhalt passt nicht zum Dateityp', 415);
  const ref = String(body.source_ref || ''); const [, id, key] = REF.exec(ref) || [];
  if (!id) throw fail('source_ref: Form gmail:<Nachricht>:<16 Zeichen sha256 des Inhalts>');
  if (sha256(bytes).slice(0, 16) !== key) throw fail('source_ref: Inhalt passt nicht zum Schlüssel');
  const m = body.mail || {};
  if (m.url && !MAIL_URL.test(String(m.url))) throw fail('mail.url: nur Links nach mail.google.com');
  const paymentId = body.payment_id == null || body.payment_id === '' ? null : String(body.payment_id);
  if (paymentId && !/^\d{1,12}$/.test(paymentId)) throw fail('payment_id: Zahlungsnummer');
  const mail = { id, part: ref, subject: text(m.subject, 200), from: text(m.from, 200), url: text(m.url, 300), paymentId };
  return { name: text(f.name, 150).replace(/[\\/]/g, '-') || 'Anhang', mime, bytes, ref, mail };
}

/** The file of this attachment in the mail folder (it arrived although the answer got lost), not yet someone's: { id, name, webViewLink } | null */
async function arrived(email, folderId, key) {
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId, pageSize: 200, format: 'json' }));
  return (list.files || []).find((f) => f.mimeType !== FOLDER && f.name.startsWith(`${key}_`) && !documents.byDrive(f.id)) || null;
}

/** fn(folderId) in the mail folder; if Drive says the folder is gone (deleted by hand), the remembered id goes and the folder is made again, once. */
async function inMailFolder(email, w, fn) {
  const get = () => filing.ensure(email, w.inbox_id, [MAIL_FOLDER], `I:${w.inbox_id}`);
  try { return await fn(await get()); } catch (e) {
    if (!/404|not ?found|nicht gefunden/i.test(e.message)) throw e;
    getDb().prepare('DELETE FROM folders WHERE user_email = ? AND path = ?').run(email, `I:${w.inbox_id}/${MAIL_FOLDER}`);
    return fn(await get());
  }
}

/** user = { email, role } → { number, status, duplicate }; duplicate only when the attachment has a file (done or in work) */
async function ingest(user, body) {
  const { name, mime, bytes, ref, mail } = check(body);
  const w = intake.watchOf(user.email);
  if (!w?.inbox_id) throw fail('Kein Eingangsordner eingerichtet (DMS, Einstellungen)', 409);
  const known = documents.byMailPart(ref, user.email);
  if (known && !documents.isPending(known)) return summary(known, true);
  const hash = sha256(bytes); const key = ref.slice(-16);
  const same = documents.byContentKey(user.email, key) || documents.byHash(hash, user.email); // also a part, also a placeholder still waiting for its file
  if (same && same.mail_part !== ref) { documents.addHint(same.id, `Gleicher Anhang auch in Mail ${mail.subject || mail.id}`.slice(0, 300)); return summary(same, true); }
  if (intake.active.has(user.email)) throw fail('Es läuft schon ein Durchgang, später nochmals', 409); // not at the same time as the folder run
  intake.active.add(user.email);
  try {
    const fileName = `${key}_${name}`;
    // The placeholder comes first and stays: it is the state of the attachment (pending, then its file, then processed)
    const ph = known || documents.create({ drive_id: `pending:${ref}`, file_name: name, mime, size_bytes: bytes.length, content_hash: hash, source_ref: ref, status: 'error', problem: 'Noch nicht hochgeladen', ...mailFields.base(mail) }, user.email);
    const { folder, up } = await inMailFolder(user.email, w, async (id) => ({ folder: id, up: await arrived(user.email, id, key)
      || JSON.parse(await gateway.callTool(user.email, 'google_drive_upload_file', { content: bytes.toString('base64'), contentEncoding: 'base64', fileName, parentId: id, mimeType: mime, format: 'json' })) }));
    documents.update(ph.id, { drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, status: 'error', problem: 'Noch nicht gelesen' });
    await intake.handle({ email: user.email, role: w.role }, { ...w, inbox_id: folder }, { id: up.id, name: fileName, webViewLink: up.webViewLink }, {}, { sourceRef: ref, mail });
    const d = documents.byDrive(up.id) || documents.bySourcePrefix(`split:${up.id}:`)[0] || documents.byMailPart(ref, user.email);
    if (!d) throw fail('Die Datei ist im Mail-Ordner, aber noch kein Dokument', 502);
    return summary(d, false);
  } finally { intake.active.delete(user.email); }
}

module.exports = { check, ingest, arrived, inMailFolder, MAX_BYTES, MAIL_FOLDER };
