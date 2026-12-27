'use strict';
/**
 * The inbox (21.12.2026): every 10 minutes from 06 to 23 o'clock (Berlin) the DMS looks into the person's folder
 * „DMS Eingang“. Each file is read (photos, also iPhone HEIC, become a PDF), gets its metadata, references (flat, contact, contract)
 * and sender contact, invoices to pay go to finance (Zahlungen), then the file is renamed and moved to where it belongs (filing.js).
 * The same file twice (content hash, per owner) makes no second document: a hint on the first, the copy goes to „DMS Eingang/Dubletten“.
 * A file that fails is tried 3 times (error rows keep their try count), then it waits under „Zu prüfen“ without further calls. One run per person at a time.
 * While the AI is not available (ai-pause.js) files that need it stay where they are and no try is counted.
 * Unclear ones (no category, property not found) go to „DMS Eingang/Zu prüfen“ and wait on the page.
 */
const { getDb, nowIso } = require('./db');
const gateway = require('./gateway');
const transfer = require('./drive-transfer');
const { load, duplicateOf, sha256 } = require('./drive-file');
const splitStore = require('./split-store');
const recovery = require('./recovery');
const documents = require('./documents');
const extract = require('./extract');
const filing = require('./filing');
const apps = require('./apps');
const financeHandover = require('./finance-handover');
const intakeSplit = require('./intake-split');
const imagePdf = require('./image-pdf');
const split = require('./split');
const pdfWork = require('./pdf-work');
const links = require('./links');
const mailFields = require('./mail-fields');
const { reviewReason, unsurePeriod } = require('./review-gate');
const linkDetect = require('./link-detect');
const aiPause = require('./ai-pause');

const FOLDER = 'application/vnd.google-apps.folder';
const MAX_TRIES = 3;
const watchOf = (email) => getDb().prepare('SELECT * FROM watch WHERE user_email = ?').get(email);
const tally = (r, k) => { r[k] = (r[k] || 0) + 1; };

/** Metadata, references, sender contact, invoice to finance; → document. existing = the error row of this file (read again, not made twice) */
async function record(user, f, { pdf, name, text, missing = '', hash, mime = 'application/pdf', sourceRef = null, parent = null, pages = '', originKey = null, channel = 'drive_inbox', folderId = null, toFinance = true, status, existing = null, mail = null, doubt = '' }) {
  const r = await extract.read({ email: user.email, name, base64: pdf.toString('base64'), text, missing, mail });
  const meta = { ...r.fields, ...(mailFields.isWhole(mail) && !pages ? mailFields.wholeFields(mail, r.fields) : {}) };
  const contact = await apps.matchContact(user, { name: meta.sender_name, iban: meta.sender_iban }).catch(() => null);
  if (contact) meta.sender_contact = contact.number;
  const data = { ...meta, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, file_name: f.name, mime, size_bytes: pdf.length, content_hash: hash || sha256(pdf), origin_key: originKey || (hash || sha256(pdf)).slice(0, 16), text_excerpt: r.text.slice(0, 4000), problem: '', ...mailFields.base(mail) };
  const made = existing ? documents.update(existing.id, { ...data, status: status || 'new', ...(channel !== 'drive_inbox' ? { channel } : {}), source_ref: sourceRef || existing.source_ref, parent_id: parent?.id ?? existing.parent_id, pages: pages || existing.pages, ...(folderId ? { folder_id: folderId } : {}) })
    : documents.create({ drive_id: f.id, channel, folder_id: folderId, ...data, ...(status ? { status } : {}), source_ref: sourceRef, parent_id: parent?.id ?? null, pages }, user.email);
  if (doubt) documents.addHint(made.id, doubt); // before anything that can fail: a repeated run keeps it
  if (r.missing) documents.addHint(made.id, `Text unvollständig: ${r.missing}. Nicht automatisch aufgeteilt, bitte prüfen.`.slice(0, 300));
  const d = await linkDetect.attach(user, made, r, { parent });
  const open = unsurePeriod(d); if (open.length) documents.update(d.id, { uncertain: [...d.uncertain, ...open] });
  if (mail) { // Zottel gave the mail to finance: the DMS only keeps the link to the payment, it never hands over itself (finance-handover.js)
    if (mail.paymentId) links.add(d.id, { kind: 'payment', ref: String(mail.paymentId), label: `Zahlung ${mail.paymentId}` });
    mailFields.flagMultiple(documents.get(d.id));
  } else if (toFinance) await financeHandover.send(user, d, pdf);
  return documents.get(d.id);
}

/** Put the file where it belongs (also used after a person fixed the metadata on the page). */
async function place(user, doc, { pdf = null, photo = false, problem = '' } = {}) {
  const d = { ...doc, links: links.list(doc.id) };
  const w = watchOf(user.email);
  const t = problem ? { problem } : await filing.target(user.email, w, d);
  if (t.problem) {
    const review = await filing.ensure(user.email, w.inbox_id, ['Zu prüfen'], `I:${w.inbox_id}`);
    if (!d.folder_id || d.folder_id !== review) await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: review, oldParentId: d.folder_id || w.inbox_id });
    return documents.update(d.id, { status: 'review', problem: t.problem, folder_id: review, folder_path: 'DMS Eingang / Zu prüfen' });
  }
  if (!pdf && imagePdf.isPhoto(d.mime)) { const l = await load(user, { id: d.drive_id, name: d.file_name }); pdf = l.pdf; photo = true; } // a photo is filed as the PDF it becomes, never renamed as it is
  const name = d.file_name_manual && d.file_name ? filing.withExt(d.file_name, photo ? 'pdf' : /\.([A-Za-z0-9]{1,5})$/.exec(d.file_name)?.[1] || 'pdf') : filing.fileName(d); // a name a person wrote stays; a photo becomes „.pdf“
  if (pdf && photo) { // the PDF takes the photo's place, the photo itself is kept aside
    const up = await transfer.put(user.email, { bytes: pdf, name, parentId: t.id, mime: 'application/pdf' });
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

/** Filing without a person looking: what review-gate.js holds back goes to „Zu prüfen“ */
const placeAuto = (user, doc, o = {}) => place(user, doc, { ...o, problem: reviewReason(documents.get(doc.id)) });

const active = new Set(); // people whose run is going on
const busy = new Set(); // `${email}:${mail part}` of the mail files being worked on (mail-status.js: not done yet, whatever the rows say)

/** The mail of a document that came by mail (its own columns), null for any other */
const mailOf = (d) => (d?.mail_id ? { id: d.mail_id, part: d.mail_part, url: d.mail_url, subject: d.mail_subject, from: d.mail_from, paymentId: d.mail_payment || null, ownScan: !!d.mail_own_scan } : null);

/** One file of the inbox, from reading to filing; the outcome is counted in `result`. defaults = what a drop folder adds ({ sourceRef, mail, channel }), see mail-intake.js and upload-intake.js.
 *  A mail document (also its error row or placeholder; w is then the person's watch with the „Mail“ folder as inbox_id) keeps its mail data, its parts and package inherit it, and it never goes to finance from here.
 *  An upload (defaults.channel, or a placeholder of channel upload; w with the „Upload“ folder) is a normal document of channel upload: its parts and package inherit the channel and it goes to finance like the inbox.
 *  Every document made from a file carries the key of that file (origin_key), so the same file again is found after it was split. */
async function handle(user, w, f, result, defaults = {}) {
  const email = user.email; const { sourceRef } = defaults;
  let known = documents.byDrive(f.id);
  if (known && !known.mail_id && defaults.mail) known = documents.update(known.id, mailFields.base(defaults.mail)); // an old row of a mail file: never to finance
  const waiting = !known && documents.pendingByKey(email, /^([0-9a-f]{16})_/.exec(f.name)?.[1], defaults.kind); // a file of a drop folder by its name prefix: it is the placeholder of that folder's channel (in the inbox itself a mail one wins, which never goes to finance)
  if (waiting) known = documents.update(waiting.id, { drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, status: 'error', problem: 'Noch nicht gelesen' });
  const mail = defaults.mail || mailOf(known);
  let channel = defaults.channel || (known?.channel === 'upload' ? 'upload' : null); // an upload: its parts and package are uploads too, and it goes to finance like the inbox
  let origin = known?.origin_key || null; // the file this run is about: every part and the package carry its key (set once the file is read)
  const ctx = { record: (u, ff, o) => record(u, ff, { mail, originKey: origin, ...(channel ? { channel } : {}), ...o }), place: placeAuto, base: { ...mailFields.base(mail), ...(channel ? { channel } : {}) } };
  if (known && known.status !== 'error') return null;
  const isPackage = known?.source_ref?.startsWith('package:'); // a package whose filing broke off goes through the split step again
  const readBefore = !!known && !isPackage && !!(known.main_cat || known.text_excerpt);
  if (!readBefore && aiPause.paused()) return tally(result, 'waiting');
  if (known && known.tries >= MAX_TRIES) { // given up: it waits for a person, no more calls
    documents.update(known.id, { status: 'review', problem: `Nach ${MAX_TRIES} Versuchen nicht lesbar: ${known.problem}`.slice(0, 500) });
    return tally(result, 'review');
  }
  const busyKey = mail && `${email}:${mail.part}`; if (busyKey) busy.add(busyKey);
  try {
    if (readBefore) return tally(result, (await placeAuto(user, { ...known, folder_id: w.inbox_id })).status === 'filed' ? 'filed' : 'review');
    const { pdf, photo, name, hash, mime, fileId } = await load(user, f);
    origin = hash.slice(0, 16); ctx.base.origin_key = origin;
    const husk = !known && documents.huskOf(email, hash, hash.slice(0, 16)); // an earlier try at this very file that never got read, its file gone: this file takes the row over
    if (husk) { known = documents.takeOver(husk.id, { drive_id: f.id, drive_url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`, status: 'error', problem: 'Noch nicht gelesen' }); if (known.channel === 'upload') { channel = 'upload'; ctx.base.channel = 'upload'; } }
    if (!known && duplicateOf(f, hash, email)) { // the same file is a document already: a hint there, the copy aside
      const aside = await filing.ensure(email, w.inbox_id, ['Dubletten'], `I:${w.inbox_id}`);
      await gateway.callTool(email, 'google_drive_move_file', { fileId: f.id, newParentId: aside, oldParentId: w.inbox_id });
      return tally(result, 'duplicate');
    }
    const { text, missing, technical } = await extract.textOf({ email, name, base64: pdf.toString('base64'), fileId }); // read in Drive when Drive holds these bytes
    if (technical && (known?.tries || 0) < MAX_TRIES - 1) throw new Error(`Text unvollständig: ${missing}`); // a technical cause: it waits for a person only after the automatic tries
    const saved = splitStore.get(email, f.id); // the plan of a run that broke off counts, the model is not asked again
    if (missing && saved) throw new Error(`Text unvollständig: ${missing}`); // the ranges of a broken run are not redone on half a text
    // no cutting apart of a whole mail, and none with wrong borders when pages are missing
    let broken = false; const pageCount = await split.pageCount(pdf).catch(() => { broken = true; return 0; }); // damaged: stays whole
    const parts = broken || missing ? null : saved ? split.withText(text, saved) : (photo && pageCount < 2) || mailFields.isWhole(mail) || known?.source_ref?.startsWith('split:') ? null
      : await split.plan(text, pageCount).catch((e) => { if (e.aiUnavailable) throw e; return null; }); // never filed unsplit for lack of AI
    if (parts?.mode) try { return await intakeSplit.splitFile(ctx, user, w, f, { pdf, name, text, hash, mime: photo ? 'application/pdf' : mime, photo, known }, parts, result); } catch (e) {
      if (!e.broken) throw e;
      broken = true; // cutting comes first: nothing was made yet
    }
    const d = await record(user, f, { pdf, name, text, missing, hash, mime, existing: known, mail, originKey: origin, parent: known?.parent_id ? { id: known.parent_id } : null, doubt: broken ? pdfWork.BROKEN : parts?.doubt, ...(channel ? { channel } : {}), ...(sourceRef ? { sourceRef } : {}) });
    return tally(result, (await placeAuto(user, { ...d, folder_id: w.inbox_id }, { pdf, photo })).status === 'filed' ? 'filed' : 'review');
  } catch (e) {
    if (e.aiUnavailable) tally(result, 'waiting'); // the file and its row stay as they are
    else { tally(result, 'error'); result.problem = e.message; documents.markError(email, f, e.message, { ...ctx.base, ...(sourceRef ? { source_ref: sourceRef } : {}) }); }
  } finally { if (busyKey) busy.delete(busyKey); }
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
    const isPart = (f) => (documents.byDrive(f.id)?.source_ref?.startsWith('split:') ? 1 : 0); // originals first: they finish their parts
    for (const f of (list.files || []).filter((x) => x.mimeType !== FOLDER).sort((a, b) => isPart(a) - isPart(b))) await handle(user, w, f, result);
    await recovery.lost(email, w);
    await financeHandover.catchUp(user, load);
  } catch (e) { result.problem = e.message; } finally { active.delete(email); }
  require('./drop-queue').kickIfOpen(email); // handed-over files that waited for this run (required here: drop-queue needs this file)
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
    await require('./drop-queue').sweepUnwatched(at);
  } finally { running = false; }
}

module.exports = { run, tick, handle, active, busy, place, load, record, duplicateOf, watchOf, berlinHour, mailOf };
