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
const split = require('./split');

const FOLDER = 'application/vnd.google-apps.folder';
const MAX_TRIES = 3;
const watchOf = (email) => getDb().prepare('SELECT * FROM watch WHERE user_email = ?').get(email);
const tally = (r, k) => { r[k] = (r[k] || 0) + 1; };

/** The file from Drive as PDF (photos, also HEIC, converted). */
async function load(user, f) {
  const raw = JSON.parse(await gateway.callTool(user.email, 'google_drive_pdfBytes', { fileId: f.id, images: true }));
  const photo = imagePdf.isPhoto(raw.mimeType);
  const pdf = photo ? await imagePdf.toPdf(Buffer.from(raw.base64, 'base64'), raw.mimeType) : Buffer.from(raw.base64, 'base64');
  return { pdf, photo, name: photo ? imagePdf.pdfName(f.name) : f.name };
}

/** Metadata, creditor, contract, invoice to finance; → document */
async function record(user, f, { pdf, name, text, sourceRef = null, parent = null, pages = '', channel = 'drive_inbox', folderId = null, toFinance = true, status }) {
  const r = await extract.read({ email: user.email, name, base64: pdf.toString('base64'), text });
  const meta = { ...r.fields };
  if (parent) { // a statement taken from a package belongs to the same property
    if (!meta.property) meta.property = parent.property_label || parent.property;
    meta.uncertain = meta.uncertain.filter((k) => k !== 'property');
  }
  const contact = await apps.matchContact(user, { name: meta.sender_name, iban: meta.sender_iban }).catch(() => null);
  if (contact) meta.creditor = contact.number;
  const contract = await apps.matchContract(user, meta.contract_no).catch(() => null);
  if (contract) meta.contract = contract.number;
  const d = documents.create({ ...meta, drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, file_name: f.name, mime: 'application/pdf',
    size_bytes: pdf.length, channel, folder_id: folderId, ...(status ? { status } : {}), source_ref: sourceRef, parent_id: parent?.id ?? null, pages, text_excerpt: r.text.slice(0, 4000) }, user.email);
  if (toFinance && ['Rechnung', 'Mahnung'].includes(d.doc_type)) { // finance decides itself whether it is still to be paid
    const out = await apps.handInvoice(user, { source: 'drive', source_ref: f.id, source_title: d.title || f.name, source_url: d.drive_url, file: { name: filing.fileName(d), mime: 'application/pdf', base64: pdf.toString('base64') } }).catch((e) => ({ error: e.message }));
    if (out.id || out.payment?.id) documents.update(d.id, { payment_id: out.id || out.payment.id });
  }
  return documents.get(d.id);
}

/**
 * One file, several documents (split.js). The parts are uploaded into the inbox first.
 *  separate: the original goes to „DMS Eingang/Originale (aufgeteilt)“, each part becomes a document.
 *  package:  the whole file is filed as one document (e.g. the owners' meeting invitation), each extract additionally,
 *            linked to it (parent) and to the same property.
 * A part that fails stays in the inbox for the next run.
 */
async function splitFile(user, w, f, { pdf, name, text }, plan, result) {
  const bufs = await split.cut(pdf, plan.parts);
  const made = [];
  for (const [i, p] of plan.parts.entries()) {
    const partName = plan.mode === 'package' ? split.extractName(f.name, p) : split.partName(f.name, i, plan.parts.length, p);
    const up = JSON.parse(await gateway.callTool(user.email, 'google_drive_upload_file', { content: bufs[i].toString('base64'), contentEncoding: 'base64', fileName: partName, parentId: w.inbox_id, mimeType: 'application/pdf', format: 'json' }));
    made.push({ f: { id: up.id, name: partName, webViewLink: up.webViewLink }, pdf: bufs[i], text: p.text, pages: split.pagesText(p), sourceRef: `split:${f.id}:${split.pagesText(p)}` });
  }
  let parent = null;
  if (plan.mode === 'package') {
    const whole = await record(user, f, { pdf, name, text });
    parent = await place(user, { ...(whole.title ? whole : documents.update(whole.id, { title: plan.what })), folder_id: w.inbox_id });
    tally(result, 'package'); tally(result, parent.status === 'filed' ? 'filed' : 'review');
  } else {
    const originals = await filing.ensure(user.email, w.inbox_id, ['Originale (aufgeteilt)'], `I:${w.inbox_id}`);
    await gateway.callTool(user.email, 'google_drive_move_file', { fileId: f.id, newParentId: originals, oldParentId: w.inbox_id });
    tally(result, 'split');
  }
  for (const m of made) {
    try {
      const d = await record(user, m.f, { pdf: m.pdf, name: m.f.name, text: m.text, sourceRef: m.sourceRef, parent, pages: m.pages });
      tally(result, (await place(user, { ...d, folder_id: w.inbox_id })).status === 'filed' ? 'filed' : 'review');
    } catch (e) { tally(result, 'error'); result.problem = e.message; }
  }
}

const propertyOf = (t) => (t.property ? { property_key: t.property.key, property_label: t.property.label } : {});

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
    return documents.update(d.id, { status: 'filed', problem: '', ...propertyOf(t), original_id: d.drive_id, drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, file_name: name, folder_id: t.id, folder_path: t.path });
  }
  await gateway.callTool(user.email, 'google_drive_rename_file', { fileId: d.drive_id, name });
  await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: t.id, oldParentId: d.folder_id || w.inbox_id });
  return documents.update(d.id, { status: 'filed', problem: '', file_name: name, folder_id: t.id, folder_path: t.path, ...propertyOf(t) });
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
        if (known) { tally(result, (await place(user, { ...known, folder_id: w.inbox_id })).status === 'filed' ? 'filed' : 'review'); continue; }
        const { pdf, photo, name } = await load(user, f);
        const text = await extract.textOf({ email, name, base64: pdf.toString('base64') });
        const parts = photo ? null : await split.plan(text, await split.pageCount(pdf)).catch(() => null);
        if (parts) { await splitFile(user, w, f, { pdf, name, text }, parts, result); continue; }
        const d = await record(user, f, { pdf, name, text });
        tally(result, (await place(user, { ...d, folder_id: w.inbox_id }, { pdf, photo })).status === 'filed' ? 'filed' : 'review');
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

module.exports = { run, tick, place, load, record, watchOf, berlinHour };
