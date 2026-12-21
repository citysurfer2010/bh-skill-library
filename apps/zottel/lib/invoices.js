'use strict';
/**
 * Invoices to pay (21.12.2026): every 30 minutes from 07 to 22 o'clock (Berlin) Zottel looks into the inbox and, if set,
 * into a Drive folder of the user, and hands what looks like an invoice to the finance app (Zahlungen), which reads it
 * into a payment order with a QR code. Mails are only read, never changed. A Drive file moves to "Verarbeitet" or
 * "Keine Rechnung" afterwards. The attachments of a mail that is an invoice (or was paid already) also go to the DMS (lib/mail-dms.js), once per mail, never in the way of finance. Photos (also iPhone HEIC) go on as PDF: the PDF lands next to the others, the photo in
 * "Verarbeitet/Originalfotos". Each mail and file is handed over once; finance also refuses duplicates itself.
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const finance = require('./finance-client');
const imagePdf = require('./image-pdf');
const mailDms = require('./mail-dms');

const EVERY_MS = 30 * 60_000;
const HOURS = [7, 22];
const MAX_TRIES = 3;
const MAX_TEXT = 14_000;
const QUERY = 'in:inbox newer_than:3d -in:sent (rechnung OR invoice OR zahlungserinnerung OR mahnung OR zahlbar OR überweisen OR "zu zahlen")';
const FOLDERS = { done: 'Verarbeitet', skip: 'Keine Rechnung', photos: 'Originalfotos' };
const now = () => new Date().toISOString();
const db = () => getDb();

const settings = (email) => {
  const r = db().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  return { active: !!r?.active, folderId: r?.folder_id || null, folderName: r?.folder_name || null, lastRun: r?.last_run || null, lastResult: r?.last_result ? JSON.parse(r.last_result) : null };
};
function save(email, patch) {
  db().prepare('INSERT OR IGNORE INTO invoice_watch (user_email) VALUES (?)').run(email);
  const cols = { active: 'active', role: 'role', folderId: 'folder_id', folderName: 'folder_name', doneId: 'done_id', skipId: 'skip_id', photosId: 'photos_id', lastRun: 'last_run', lastResult: 'last_result' };
  for (const [k, c] of Object.entries(cols)) if (patch[k] !== undefined) db().prepare(`UPDATE invoice_watch SET ${c} = ? WHERE user_email = ?`).run(k === 'active' ? (patch[k] ? 1 : 0) : k === 'lastResult' ? JSON.stringify(patch[k]) : patch[k], email);
  return settings(email);
}

const seen = (email, source, ref) => db().prepare('SELECT * FROM invoice_seen WHERE user_email = ? AND source = ? AND ref = ?').get(email, source, ref);
function mark(email, source, ref, outcome, paymentId = null) {
  const before = seen(email, source, ref);
  db().prepare(`INSERT INTO invoice_seen (user_email, source, ref, outcome, payment_id, tries, at) VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT (user_email, source, ref) DO UPDATE SET outcome = excluded.outcome, payment_id = excluded.payment_id, tries = tries + 1, at = excluded.at`).run(email, source, ref, outcome, paymentId, now());
  return before;
}
/** Handled for good, or tried too often. */
const done = (row) => !!row && (row.outcome !== 'error' || row.tries >= MAX_TRIES);

/** "ID: <id> | Von: … | Betreff: … | <date> | Thread: …" lines of google_gmail_search. */
function mailsOf(text) {
  return String(text || '').split('\n').map((l) => /^ID:\s*([\w-]+)\s*\|\s*Von:\s*(.*?)\s*\|\s*Betreff:\s*(.*?)\s*\|/.exec(l)).filter(Boolean).map((m) => ({ id: m[1], from: m[2], subject: m[3] }));
}

function tally(result, outcome) { result[outcome] = (result[outcome] || 0) + 1; }

const mailUrl = (email, id) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${id}`;
const DAY_MS = 24 * 3600_000;
const DMS_FILES = 10; const DMS_MS = 120_000; // per run: more waits for the next one
/** After finance: the attachments to the DMS, one marker per attachment (key = content) and one per mail when all are handled (a failure is retried 3 times). Never throws; finance has its answer already. */
async function toDms(email, role, m, result, budget, text) {
  const fin = seen(email, 'mail', m.id);
  if (!['created', 'duplicate', 'already_paid'].includes(fin?.outcome) || done(seen(email, 'dms', m.id))) return; // not an invoice: nothing for the archive
  const wait = seen(email, 'dms-wait', m.id); // no inbox folder at the DMS: looked at again once a day
  if (wait && Date.now() - Date.parse(wait.at) < DAY_MS) return;
  const store = { skip: (ref) => done(seen(email, 'dms', ref)), mark: (ref, outcome) => mark(email, 'dms', ref, outcome) };
  try {
    const r = await mailDms.hand(email, role, m, { paymentId: fin.payment_id, mailUrl: mailUrl(email, m.id), text, store, budget });
    for (const [k, n] of [['dms', r.sent], ['dms_duplicate', r.duplicate], ['dms_error', r.failed + r.waiting]]) if (n) result[k] = (result[k] || 0) + n;
    if (r.noInbox) mark(email, 'dms-wait', m.id, 'no_inbox');
    if (r.complete) mark(email, 'dms', m.id, r.files ? 'sent' : 'none');
  } catch (e) { result.dms_error = (result.dms_error || 0) + 1; }
}

async function scanMail(email, role, result) {
  const budget = { files: DMS_FILES, until: Date.now() + DMS_MS };
  for (const m of mailsOf(await gateway.callTool(email, 'google_gmail_search', { query: QUERY, maxResults: 15 }))) {
    if (done(seen(email, 'mail', m.id))) { await toDms(email, role, m, result, budget); continue; }
    try {
      const mailText = String(await gateway.callTool(email, 'google_gmail_get', { messageId: m.id, format: 'full' }));
      const body = mailText.slice(0, 6000);
      const files = await gateway.callTool(email, 'google_gmail_attachmentText', { messageId: m.id }).catch(() => '');
      const text = `${body}\n\n${String(files || '').slice(0, MAX_TEXT - body.length)}`;
      const out = await finance.hand(email, role, { source: 'mail', source_ref: m.id, source_title: m.subject.slice(0, 200), source_url: mailUrl(email, m.id), text });
      const outcome = out.skipped || (out.duplicate ? 'duplicate' : 'created');
      mark(email, 'mail', m.id, outcome, out.id || null); tally(result, outcome);
      await toDms(email, role, m, result, budget, mailText);
    } catch (e) {
      mark(email, 'mail', m.id, 'error'); tally(result, 'error'); result.problem = e.message;
      if (e.status === 401 || e.status === 403) throw e; // no access: stop, and say so on "Mein Zottel"
    }
  }
}

const COLUMN = { done: ['done_id', 'doneId'], skip: ['skip_id', 'skipId'], photos: ['photos_id', 'photosId'] };
/** Sub folder of the watched one ("Originalfotos" inside "Verarbeitet"), made once and remembered. */
async function folderId(email, kind) {
  const w = db().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  const [col, key] = COLUMN[kind];
  if (w[col]) return w[col];
  const parentId = kind === 'photos' ? await folderId(email, 'done') : w.folder_id;
  const made = JSON.parse(await gateway.callTool(email, 'google_drive_create_folder', { name: FOLDERS[kind], parentId, format: 'json' }));
  save(email, { [key]: made.id });
  return made.id;
}

async function scanFolder(email, role, result) {
  const w = db().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  if (!w?.folder_id) return;
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: w.folder_id, pageSize: 50, format: 'json' }));
  for (const f of (list.files || []).filter((x) => x.mimeType !== 'application/vnd.google-apps.folder')) {
    if (done(seen(email, 'drive', f.id))) continue;
    let file;
    try { file = JSON.parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId: f.id, images: true })); } catch { file = null; }
    if (!file?.base64) { mark(email, 'drive', f.id, 'unreadable'); tally(result, 'unreadable'); continue; } // e.g. an Office file
    try {
      const photo = imagePdf.isPhoto(file.mimeType);
      const pdf = photo ? await imagePdf.toPdf(Buffer.from(file.base64, 'base64'), file.mimeType) : null;
      const name = photo ? imagePdf.pdfName(f.name) : file.filename || f.name;
      const out = await finance.hand(email, role, { source: 'drive', source_ref: f.id, source_title: name, source_url: `https://drive.google.com/file/d/${f.id}/view`, file: { name, mime: 'application/pdf', base64: pdf ? pdf.toString('base64') : file.base64 } });
      const outcome = out.skipped || (out.duplicate ? 'duplicate' : 'created');
      mark(email, 'drive', f.id, outcome, out.id || null); tally(result, outcome);
      const target = await folderId(email, outcome === 'not_invoice' ? 'skip' : 'done');
      if (!pdf) await gateway.callTool(email, 'google_drive_move_file', { fileId: f.id, newParentId: target, oldParentId: w.folder_id });
      else { // the PDF takes the photo's place, the photo itself is kept aside
        await gateway.callTool(email, 'google_drive_upload_file', { content: pdf.toString('base64'), contentEncoding: 'base64', fileName: name, parentId: target, mimeType: 'application/pdf', format: 'json' });
        await gateway.callTool(email, 'google_drive_move_file', { fileId: f.id, newParentId: await folderId(email, 'photos'), oldParentId: w.folder_id });
      }
    } catch (e) {
      mark(email, 'drive', f.id, 'error'); tally(result, 'error'); result.problem = e.message;
      if (e.status === 401 || e.status === 403) throw e;
    }
  }
}

/** One run for one user; the result is kept for "Mein Zottel". */
async function run(email) {
  const w = db().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  const result = {};
  save(email, { lastRun: now() });
  try { await scanMail(email, w?.role || 'user', result); await scanFolder(email, w?.role || 'user', result); } catch (e) { result.problem = e.message; }
  save(email, { lastResult: result });
  return result;
}

// formatToParts: a German hour alone reads "06 Uhr", which is no number.
const berlinHour = (at) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).find((x) => x.type === 'hour').value);
let running = false;
/** Called every minute: runs whoever is due, one after the other. */
async function tick(at = new Date()) {
  const h = berlinHour(at);
  if (running || h < HOURS[0] || h >= HOURS[1]) return 0;
  running = true;
  try {
    const due = db().prepare('SELECT user_email FROM invoice_watch WHERE active = 1 AND (last_run IS NULL OR last_run < ?)').all(new Date(at - EVERY_MS).toISOString());
    for (const { user_email: email } of due) await run(email).catch((e) => console.error(`[zottel] invoices: ${e.message}`));
    return due.length;
  } finally { running = false; }
}

module.exports = { settings, save, run, tick, mailsOf, QUERY, FOLDERS };
