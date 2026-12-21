'use strict';
/**
 * The inbox (21.12.2026): every 10 minutes from 06 to 23 o'clock (Berlin) the DMS looks into the person's folder
 * „DMS Eingang“. Each file is read (photos, also iPhone HEIC, become a PDF), gets its metadata, creditor and contract,
 * invoices to pay go to finance (Zahlungen), then the file is renamed and moved to where it belongs (filing.js).
 * Unclear ones (no category, property not found) go to „DMS Eingang/Zu prüfen“ and wait on the page.
 */
const { getDb, nowIso } = require('./db');
const gateway = require('./gateway');
const documents = require('./documents');
const extract = require('./extract');
const filing = require('./filing');
const apps = require('./apps');
const imagePdf = require('./image-pdf');

const FOLDER = 'application/vnd.google-apps.folder';
const MAX_TRIES = 3;
const watchOf = (email) => getDb().prepare('SELECT * FROM watch WHERE user_email = ?').get(email);
const tally = (r, k) => { r[k] = (r[k] || 0) + 1; };

/** Read, link, hand on; → document */
async function take(user, w, f) {
  const raw = JSON.parse(await gateway.callTool(user.email, 'google_drive_pdfBytes', { fileId: f.id, images: true }));
  const photo = imagePdf.isPhoto(raw.mimeType);
  const pdf = photo ? await imagePdf.toPdf(Buffer.from(raw.base64, 'base64'), raw.mimeType) : Buffer.from(raw.base64, 'base64');
  const r = await extract.read({ email: user.email, name: photo ? imagePdf.pdfName(f.name) : f.name, base64: pdf.toString('base64') });
  const meta = { ...r.fields };
  const contact = await apps.matchContact(user, { name: meta.sender_name, iban: meta.sender_iban }).catch(() => null);
  if (contact) meta.creditor = contact.number;
  const contract = await apps.matchContract(user, meta.contract_no).catch(() => null);
  if (contract) meta.contract = contract.number;
  const d = documents.create({ ...meta, drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, file_name: f.name, mime: 'application/pdf',
    size_bytes: pdf.length, channel: 'drive_inbox', text_excerpt: r.text.slice(0, 4000) }, user.email);
  if (['Rechnung', 'Mahnung'].includes(d.doc_type)) { // finance decides itself whether it is still to be paid
    const out = await apps.handInvoice(user, { source: 'drive', source_ref: f.id, source_title: d.title || f.name, source_url: d.drive_url, file: { name: filing.fileName(d), mime: 'application/pdf', base64: pdf.toString('base64') } }).catch((e) => ({ error: e.message }));
    if (out.id || out.payment?.id) documents.update(d.id, { payment_id: out.id || out.payment.id });
  }
  return { d: documents.get(d.id), pdf, photo };
}

/** Put the file where it belongs (also used after a person fixed the metadata on the page). */
async function place(user, d, { pdf = null, photo = false } = {}) {
  const w = watchOf(user.email);
  const t = await filing.target(user.email, w, d);
  if (t.problem) {
    const review = await filing.ensure(user.email, w.inbox_id, ['Zu prüfen'], `I:${w.inbox_id}`);
    if (!d.folder_id || d.folder_id !== review) await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: review, oldParentId: d.folder_id || w.inbox_id });
    return documents.update(d.id, { status: 'review', problem: t.problem, folder_id: review, folder_path: 'DMS Eingang / Zu prüfen' });
  }
  const name = filing.fileName(d);
  if (pdf && photo) { // the PDF takes the photo's place, the photo itself is kept aside
    const up = JSON.parse(await gateway.callTool(user.email, 'google_drive_upload_file', { content: pdf.toString('base64'), contentEncoding: 'base64', fileName: name, parentId: t.id, mimeType: 'application/pdf', format: 'json' }));
    const originals = await filing.ensure(user.email, w.inbox_id, ['Originalfotos'], `I:${w.inbox_id}`);
    await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: originals, oldParentId: d.folder_id || w.inbox_id });
    return documents.update(d.id, { status: 'filed', problem: '', original_id: d.drive_id, drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, file_name: name, folder_id: t.id, folder_path: t.path });
  }
  await gateway.callTool(user.email, 'google_drive_rename_file', { fileId: d.drive_id, name });
  await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: t.id, oldParentId: d.folder_id || w.inbox_id });
  return documents.update(d.id, { status: 'filed', problem: '', file_name: name, folder_id: t.id, folder_path: t.path });
}

async function run(email) {
  const w = watchOf(email); const result = {};
  if (!w?.inbox_id) return result;
  const user = { email, role: w.role };
  getDb().prepare('UPDATE watch SET last_run = ? WHERE user_email = ?').run(nowIso(), email);
  try {
    const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: w.inbox_id, pageSize: 50, format: 'json' }));
    for (const f of (list.files || []).filter((x) => x.mimeType !== FOLDER)) {
      let known = documents.byDrive(f.id);
      if (known && (known.status !== 'error' || known.tries >= MAX_TRIES)) continue;
      if (known && !known.text_excerpt && !known.main_cat) { getDb().prepare('DELETE FROM documents WHERE id = ?').run(known.id); known = null; } // never read: read again
      try {
        const { d, pdf, photo } = known ? { d: known } : await take(user, w, f);
        const placed = await place(user, { ...d, folder_id: w.inbox_id }, { pdf, photo });
        tally(result, placed.status === 'filed' ? 'filed' : 'review');
      } catch (e) {
        tally(result, 'error'); result.problem = e.message;
        const row = documents.byDrive(f.id) || documents.create({ drive_id: f.id, file_name: f.name, channel: 'drive_inbox' }, email);
        getDb().prepare("UPDATE documents SET status = 'error', problem = ?, tries = tries + 1 WHERE id = ?").run(e.message.slice(0, 500), row.id);
      }
    }
  } catch (e) { result.problem = e.message; }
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
      if (w.last_run && at - new Date(w.last_run) < 10 * 60_000) continue;
      await run(w.user_email);
    }
  } finally { running = false; }
}

module.exports = { run, tick, take, place, watchOf, berlinHour };
