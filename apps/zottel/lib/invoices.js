'use strict';
/**
 * Invoices to pay (21.12.2026): every 30 minutes from 07 to 22 o'clock (Berlin) Zottel looks into the inbox and, if set,
 * into a Drive folder of the user, and hands what looks like an invoice to the finance app (Zahlungen), which reads it
 * into a payment order with a QR code. Mails are only read. A Drive file moves to "Verarbeitet" or "Keine Rechnung"
 * afterwards. Photos (also iPhone HEIC) go on as PDF: the PDF lands next to the others, the photo in
 * "Verarbeitet/Originalfotos". Each mail and file is handed over once; finance also refuses duplicates itself.
 * Right after it the mails go to the DMS (lib/mail-documents.js, same switch).
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const finance = require('./finance-client');
const imagePdf = require('./image-pdf');
const mailDocuments = require('./mail-documents');
const { mailsOf } = require('./mail-search');
const { mailUrl } = require('./mail-dms');
const { seen, mark, done, inHours, handOver, interrupted } = require('./seen');
const { locked } = require('./user-lock');

const EVERY_MS = 30 * 60_000;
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

function tally(result, outcome) { result[outcome] = (result[outcome] || 0) + 1; }

async function scanMail(email, role, result) {
  for (const m of mailsOf(await gateway.callTool(email, 'google_gmail_search', { query: QUERY, maxResults: 15 }))) {
    if (done(seen(email, 'mail', m.id)) || seen(email, 'pay-mail', m.id)) continue; // handled, or its file went to finance already
    if (interrupted(email, m.id)) { mark(email, 'mail', m.id, 'unclear'); tally(result, 'check'); continue; }
    try {
      const mailText = String(await gateway.callTool(email, 'google_gmail_get', { messageId: m.id, format: 'full' }));
      const body = mailText.slice(0, 6000);
      const files = await gateway.callTool(email, 'google_gmail_attachmentText', { messageId: m.id }).catch(() => '');
      const text = `${body}\n\n${String(files || '').slice(0, MAX_TEXT - body.length)}`;
      const give = () => finance.hand(email, role, { source: 'mail', source_ref: m.id, source_title: m.subject.slice(0, 200), source_url: mailUrl(email, m.id), text }).catch((e) => {
        if (!e.status) mark(email, 'noanswer', m.id, 'mail'); // finance may have it: only this way may try again
        throw e;
      });
      await handOver(email, m.id, give, (out) => {
        const outcome = out.skipped || (out.duplicate ? 'duplicate' : 'created');
        mark(email, 'mail', m.id, outcome, out.id || null); tally(result, outcome);
      });
    } catch (e) {
      mark(email, 'mail', m.id, 'error'); tally(result, 'error'); result.problem = e.message;
      if (!seen(email, 'noanswer', m.id)) mark(email, 'refused', m.id, 'mail'); // finance surely has nothing of this mail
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
const run = (email) => locked(email, () => runNow(email));
async function runNow(email) {
  const w = db().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  const result = {};
  save(email, { lastRun: now() });
  try { await scanMail(email, w?.role || 'user', result); await scanFolder(email, w?.role || 'user', result); } catch (e) { result.problem = e.message; }
  save(email, { lastResult: result });
  return result;
}

let running = false;
/** Called every minute: runs whoever is due, one after the other. */
async function tick(at = new Date()) {
  if (running || !inHours(at)) return 0;
  running = true;
  try {
    const due = db().prepare('SELECT user_email FROM invoice_watch WHERE active = 1 AND (last_run IS NULL OR last_run < ?)').all(new Date(at - EVERY_MS).toISOString());
    for (const { user_email: email } of due) {
      await run(email).catch((e) => console.error(`[zottel] invoices: ${e.message}`));
      mailDocuments.run(email, { at }); // not awaited: its own budget and lock, nobody waits for another's scans
    }
    return due.length;
  } finally { running = false; }
}

module.exports = { settings, save, run, tick, mailsOf, QUERY, FOLDERS };
