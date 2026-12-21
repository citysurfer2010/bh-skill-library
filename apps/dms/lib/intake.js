'use strict';
/**
 * The inbox (21.12.2026): every 10 minutes from 06 to 23 o'clock (Berlin) the DMS looks into the person's folder
 * „DMS Eingang“. Each file is read (photos, also iPhone HEIC, become a PDF), gets its metadata, references (flat, contact, contract)
 * and sender contact, invoices to pay go to finance (Zahlungen), then the file is renamed and moved to where it belongs (filing.js).
 * The same file twice (content hash, per owner) makes no second document: a hint on the first, the copy goes to „DMS Eingang/Dubletten“.
 * A file that fails is tried 3 times (error rows keep their try count), then it waits under „Zu prüfen“ without further calls. One run per person at a time.
 * Unclear ones (no category, property not found) go to „DMS Eingang/Zu prüfen“ and wait on the page.
 */
const { getDb, nowIso } = require('./db');
const gateway = require('./gateway');
const documents = require('./documents');
const extract = require('./extract');
const filing = require('./filing');
const apps = require('./apps');
const financeHandover = require('./finance-handover');
const intakeSplit = require('./intake-split');
const imagePdf = require('./image-pdf');
const split = require('./split');
const links = require('./links');
const mailFields = require('./mail-fields');
const linkDetect = require('./link-detect');
const crypto = require('crypto');

const FOLDER = 'application/vnd.google-apps.folder';
const MAX_TRIES = 3;
const watchOf = (email) => getDb().prepare('SELECT * FROM watch WHERE user_email = ?').get(email);
const tally = (r, k) => { r[k] = (r[k] || 0) + 1; };

/** The file from Drive as PDF (photos, also HEIC, converted). */
async function load(user, f) {
  const raw = JSON.parse(await gateway.callTool(user.email, 'google_drive_pdfBytes', { fileId: f.id, images: true }));
  const photo = imagePdf.isPhoto(raw.mimeType);
  const bytes = Buffer.from(raw.base64, 'base64');
  const pdf = photo ? await imagePdf.toPdf(bytes, raw.mimeType) : bytes;
  return { pdf, photo, name: photo ? imagePdf.pdfName(f.name) : f.name, hash: sha256(bytes), mime: raw.mimeType };
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** The document of this person that already has this file, with a hint on it; null when the file is new. */
function duplicateOf(f, hash, owner) {
  const dup = documents.byHash(hash, owner) || documents.byOriginKey(owner, hash.slice(0, 16)); // also a part of this file when it was split and the original row is gone
  if (!dup || dup.drive_id === f.id || dup.original_id === f.id) return null;
  documents.addHint(dup.id, `Gleiche Datei nochmals eingegangen: ${f.name} (Drive ${f.id})`);
  return dup;
}

/** Metadata, references, sender contact, invoice to finance; → document. existing = the error row of this file (read again, not made twice) */
async function record(user, f, { pdf, name, text, hash, mime = 'application/pdf', sourceRef = null, parent = null, pages = '', originKey = null, channel = 'drive_inbox', folderId = null, toFinance = true, status, existing = null, mail = null }) {
  const r = await extract.read({ email: user.email, name, base64: pdf.toString('base64'), text });
  const meta = { ...r.fields };
  const contact = await apps.matchContact(user, { name: meta.sender_name, iban: meta.sender_iban }).catch(() => null);
  if (contact) meta.sender_contact = contact.number;
  const data = { ...meta, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, file_name: f.name, mime, size_bytes: pdf.length, content_hash: hash || sha256(pdf), origin_key: originKey || (hash || sha256(pdf)).slice(0, 16), text_excerpt: r.text.slice(0, 4000), problem: '', ...mailFields.base(mail) };
  const made = existing ? documents.update(existing.id, { ...data, status: status || 'new', ...(channel !== 'drive_inbox' ? { channel } : {}), source_ref: sourceRef || existing.source_ref, parent_id: parent?.id ?? existing.parent_id, pages: pages || existing.pages, ...(folderId ? { folder_id: folderId } : {}) })
    : documents.create({ drive_id: f.id, channel, folder_id: folderId, ...data, ...(status ? { status } : {}), source_ref: sourceRef, parent_id: parent?.id ?? null, pages }, user.email);
  const d = await linkDetect.attach(user, made, r, { parent });
  if (mail) { // Zottel gave the mail to finance: the DMS only keeps the link to the payment, it never hands over itself (finance-handover.js)
    if (mail.paymentId) links.add(d.id, { kind: 'payment', ref: String(mail.paymentId), label: `Zahlung ${mail.paymentId}` });
    mailFields.flagMultiple(documents.get(d.id));
  } else if (toFinance) await financeHandover.send(user, d, pdf);
  return documents.get(d.id);
}

/** Put the file where it belongs (also used after a person fixed the metadata on the page). */
async function place(user, doc, { pdf = null, photo = false } = {}) {
  const d = { ...doc, links: links.list(doc.id) };
  const w = watchOf(user.email);
  const t = await filing.target(user.email, w, d);
  if (t.problem) {
    const review = await filing.ensure(user.email, w.inbox_id, ['Zu prüfen'], `I:${w.inbox_id}`);
    if (!d.folder_id || d.folder_id !== review) await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: review, oldParentId: d.folder_id || w.inbox_id });
    return documents.update(d.id, { status: 'review', problem: t.problem, folder_id: review, folder_path: 'DMS Eingang / Zu prüfen' });
  }
  if (!pdf && imagePdf.isPhoto(d.mime)) { const l = await load(user, { id: d.drive_id, name: d.file_name }); pdf = l.pdf; photo = true; } // a photo is filed as the PDF it becomes, never renamed as it is
  const name = d.file_name_manual && d.file_name ? filing.withExt(d.file_name, photo ? 'pdf' : /\.([A-Za-z0-9]{1,5})$/.exec(d.file_name)?.[1] || 'pdf') : filing.fileName(d); // a name a person wrote stays; a photo becomes „.pdf“
  if (pdf && photo) { // the PDF takes the photo's place, the photo itself is kept aside
    const up = JSON.parse(await gateway.callTool(user.email, 'google_drive_upload_file', { content: pdf.toString('base64'), contentEncoding: 'base64', fileName: name, parentId: t.id, mimeType: 'application/pdf', format: 'json' }));
    const photoId = d.drive_id;
    // the new file is remembered at once: if something fails below, the next run knows the PDF and does not make it again
    const filed = documents.update(d.id, { status: 'filed', problem: '', original_id: photoId, drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, mime: 'application/pdf', size_bytes: pdf.length, file_name: name, folder_id: t.id, folder_path: t.path });
    try {
      const originals = await filing.ensure(user.email, w.inbox_id, ['Originalfotos'], `I:${w.inbox_id}`);
      await gateway.callTool(user.email, 'google_drive_move_file', { fileId: photoId, newParentId: originals, oldParentId: d.folder_id || w.inbox_id });
    } catch (e) { documents.addHint(d.id, `Originalfoto blieb im Eingang: ${e.message}`.slice(0, 300)); }
    return documents.get(filed.id);
  }
  await gateway.callTool(user.email, 'google_drive_rename_file', { fileId: d.drive_id, name });
  await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: t.id, oldParentId: d.folder_id || w.inbox_id });
  return documents.update(d.id, { status: 'filed', problem: '', file_name: name, folder_id: t.id, folder_path: t.path });
}

const active = new Set(); // people whose run is going on

/** The mail of a document that came by mail (its own columns), null for any other */
const mailOf = (d) => (d?.mail_id ? { id: d.mail_id, part: d.mail_part, url: d.mail_url, subject: d.mail_subject, from: d.mail_from } : null);

/** One file of the inbox, from reading to filing; the outcome is counted in `result`. defaults = what a drop folder adds ({ sourceRef, mail, channel }), see mail-intake.js and upload-intake.js.
 *  A mail document (also its error row or placeholder; w is then the person's watch with the „Mail“ folder as inbox_id) keeps its mail data, its parts and package inherit it, and it never goes to finance from here.
 *  An upload (defaults.channel, or a placeholder of channel upload; w with the „Upload“ folder) is a normal document of channel upload: its parts and package inherit the channel and it goes to finance like the inbox.
 *  Every document made from a file carries the key of that file (origin_key), so the same file again is found after it was split. */
async function handle(user, w, f, result, defaults = {}) {
  const email = user.email; const { sourceRef } = defaults;
  let known = documents.byDrive(f.id);
  const waiting = !known && documents.pendingByKey(email, /^([0-9a-f]{16})_/.exec(f.name)?.[1], defaults.kind); // a file of a drop folder by its name prefix: it is the placeholder of that folder's channel (in the inbox itself a mail one wins, which never goes to finance)
  if (waiting) known = documents.update(waiting.id, { drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, status: 'error', problem: 'Noch nicht gelesen' });
  const mail = defaults.mail || mailOf(known);
  let channel = defaults.channel || (known?.channel === 'upload' ? 'upload' : null); // an upload: its parts and package are uploads too, and it goes to finance like the inbox
  let origin = known?.origin_key || null; // the file this run is about: every part and the package carry its key (set once the file is read)
  const ctx = { record: (u, ff, o) => record(u, ff, { mail, originKey: origin, ...(channel ? { channel } : {}), ...o }), place, base: { ...mailFields.base(mail), ...(channel ? { channel } : {}) } };
  if (known && known.status === 'error' && known.tries >= MAX_TRIES) { // given up: it waits for a person, no more calls
    documents.update(known.id, { status: 'review', problem: `Nach ${MAX_TRIES} Versuchen nicht lesbar: ${known.problem}`.slice(0, 500) });
    return tally(result, 'review');
  }
  if (known && known.status !== 'error') return null;
  try {
    const isPackage = known?.source_ref?.startsWith('package:'); // a package whose filing broke off goes through the split step again
    if (known && !isPackage && (known.main_cat || known.text_excerpt)) return tally(result, (await place(user, { ...known, folder_id: w.inbox_id })).status === 'filed' ? 'filed' : 'review');
    const { pdf, photo, name, hash, mime } = await load(user, f);
    origin = hash.slice(0, 16); ctx.base.origin_key = origin;
    const husk = !known && documents.huskOf(email, hash, hash.slice(0, 16)); // an earlier try at this very file that never got read, its file gone: this file takes the row over
    if (husk) { known = documents.takeOver(husk.id, { drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, status: 'error', problem: 'Noch nicht gelesen' }); if (known.channel === 'upload') { channel = 'upload'; ctx.base.channel = 'upload'; } }
    if (!known && duplicateOf(f, hash, email)) { // the same file is a document already: a hint there, the copy aside
      const aside = await filing.ensure(email, w.inbox_id, ['Dubletten'], `I:${w.inbox_id}`);
      await gateway.callTool(email, 'google_drive_move_file', { fileId: f.id, newParentId: aside, oldParentId: w.inbox_id });
      return tally(result, 'duplicate');
    }
    const text = await extract.textOf({ email, name, base64: pdf.toString('base64') });
    const prior = documents.bySourcePrefix(`split:${f.id}:`); // what a broken run left: its ranges count, the model is not asked again
    const parts = photo || known?.source_ref?.startsWith('split:') ? null : prior.length ? split.fromRefs(text, prior.map((r) => r.source_ref), isPackage ? 'package' : 'separate', known?.subject)
      : await split.plan(text, await split.pageCount(pdf)).catch(() => null);
    if (parts) return await intakeSplit.splitFile(ctx, user, w, f, { pdf, name, text, hash, known }, parts, result);
    const d = await record(user, f, { pdf, name, text, hash, mime, existing: known, mail, originKey: origin, ...(channel ? { channel } : {}), ...(sourceRef ? { sourceRef } : {}) });
    return tally(result, (await place(user, { ...d, folder_id: w.inbox_id }, { pdf, photo })).status === 'filed' ? 'filed' : 'review');
  } catch (e) { tally(result, 'error'); result.problem = e.message; documents.markError(email, f, e.message, { ...ctx.base, ...(sourceRef ? { source_ref: sourceRef } : {}) }); }
  return null;
}

async function run(email) {
  const w = watchOf(email); const result = {};
  if (!w?.inbox_id) return result;
  if (active.has(email)) throw Object.assign(new Error('Es läuft schon ein Durchgang'), { status: 409 });
  const user = { email, role: w.role };
  active.add(email);
  try {
    getDb().prepare('UPDATE watch SET last_run = ? WHERE user_email = ?').run(nowIso(), email);
    const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: w.inbox_id, pageSize: 50, format: 'json' }));
    for (const f of (list.files || []).filter((x) => x.mimeType !== FOLDER)) await handle(user, w, f, result);
    await financeHandover.catchUp(user, load);
  } catch (e) { result.problem = e.message; } finally { active.delete(email); }
  require('./upload-intake').kickIfOpen(email); // uploads that waited for this run (required here: upload-intake needs this file)
  getDb().prepare('UPDATE watch SET last_result = ? WHERE user_email = ?').run(JSON.stringify(result), email);
  return result;
}

const berlinHour = (at) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).find((x) => x.type === 'hour').value);
let running = false;
async function tick(at = new Date()) {
  const h = berlinHour(at); if (running || h < 6 || h >= 23) return;
  running = true;
  try {
    for (const w of getDb().prepare('SELECT * FROM watch WHERE active = 1 AND inbox_id IS NOT NULL').all()) {
      if (active.has(w.user_email) || (w.last_run && at - new Date(w.last_run) < 10 * 60_000)) continue;
      await run(w.user_email).catch(() => null);
      await require('./mail-cleanup').run(w.user_email).catch(() => null); // mail files that were left behind
    }
  } finally { running = false; }
}

module.exports = { run, tick, handle, active, place, load, record, duplicateOf, watchOf, berlinHour };
