'use strict';
/**
 * What the drop folders of „DMS Eingang“ left behind (21.12.2026, upload 22.12.2026): „Mail“ (Gmail attachments, mail-intake.js) and „Upload“ (files uploaded in the DMS,
 * upload-intake.js). Runs after each folder run of a person (intake.tick) and right after an upload, light: nothing happens for people without such documents.
 *  - a file in a drop folder without a document: its name prefix (the content key) names the placeholder it belongs to, then it is processed like any file of that channel;
 *    without any placeholder (an old case) it becomes a document of its own (mail: a mail document, never handed to finance, mail-fields.js; upload: channel upload).
 *  - at most 5 files per run (result.left = more are waiting, the caller runs again). The person's lock is taken per file; a file whose turn finds the person's run going waits (result.busy).
 *  - an error row of such a file (a part, a reading that failed) is tried again by the same step (not with `fresh`, see drop-queue.js).
 *  - a placeholder older than 24 hours without a file goes to „Zu prüfen“: the file did not arrive.
 */
const { getDb } = require('./db');
const documents = require('./documents');
const gateway = require('./gateway');
const intake = require('./intake');
const drop = require('./drop-folders');
const aiPause = require('./ai-pause');

const DAY_MS = 24 * 3600_000;
const MAX_FILES = 5;
const NOT_ARRIVED = 'Anhang aus Mail nicht angekommen';
const NOT_ARRIVED_UPLOAD = 'Upload nicht angekommen';
// per folder: which placeholders it takes (documents.pendingByKey kind) and what a file without a placeholder becomes
const SOURCES = [
  { folder: drop.MAIL_FOLDER, kind: 'mail', defaults: (f, mine) => ({ kind: 'mail', ...(mine ? {} : { mail: { id: `orphan:${f.id}`, part: `orphan:${f.id}`, url: '', subject: '', from: '' } }) }) },
  { folder: drop.UPLOAD_FOLDER, kind: 'upload', defaults: () => ({ kind: 'upload', channel: 'upload' }) },
];

/** The lock of the person's run is held for ONE file at a time (not the whole round), so a mail hand-over or a folder run waits at most for one file. */
async function one(email, user, wm, f, src, result) {
  if (intake.active.has(email)) { result.busy = true; return false; }
  intake.active.add(email);
  try {
    const known = documents.byDrive(f.id);
    if (known && known.status !== 'error') return true;
    const mine = known || documents.pendingByKey(email, /^([0-9a-f]{16})_/.exec(f.name)?.[1], src.kind); // handle() takes a placeholder over by the name prefix
    await intake.handle(user, wm, f, result, src.defaults(f, src.kind === 'mail' ? !!mine?.mail_id : !!mine));
    return true;
  } finally { intake.active.delete(email); }
}

/** fresh: only files that were never tried (the rounds right after a hand-over) */
async function run(email, { fresh = false } = {}) {
  const w = intake.watchOf(email); const result = {};
  const has = getDb().prepare("SELECT 1 FROM documents WHERE owner = ? AND (mail_id <> '' OR channel = 'upload') LIMIT 1").get(email);
  if (!w?.inbox_id || !has) return result;
  try {
    const stale = new Date(Date.now() - DAY_MS).toISOString();
    for (const d of getDb().prepare("SELECT id, channel FROM documents WHERE owner = ? AND drive_id LIKE 'pending:%' AND status = 'error' AND created_at < ?").all(email, stale)) {
      const why = d.channel === 'upload' ? NOT_ARRIVED_UPLOAD : NOT_ARRIVED;
      documents.update(d.id, { status: 'review', problem: why }); documents.addHint(d.id, why);
    }
    const user = { email, role: w.role }; let handled = 0;
    for (const src of SOURCES) {
      if (handled >= MAX_FILES || result.busy || aiPause.paused()) break;
      await drop.inSubfolder(email, w, src.folder, async (folder) => {
        const wm = { ...w, inbox_id: folder };
        const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: folder, pageSize: 200, format: 'json' }));
        for (const f of (list.files || []).filter((x) => x.mimeType !== drop.FOLDER)) {
          const known = documents.byDrive(f.id);
          if (known && known.status !== 'error') continue;
          if (fresh && known?.tries) continue;
          if (handled >= MAX_FILES) { result.left = true; break; } // the rest at the next round
          if (aiPause.paused() || !(await one(email, user, wm, f, src, result))) break;
          handled += 1;
        }
      });
    }
  } catch (e) { result.problem = e.message; }
  return result;
}

module.exports = { run, NOT_ARRIVED, NOT_ARRIVED_UPLOAD };
