'use strict';
/**
 * What a mail attachment left behind (21.12.2026), after each folder run of a person (intake.tick), light: nothing happens for people without mail documents.
 *  - a file in „DMS Eingang/Mail“ without a document: its name prefix (the content key) names the placeholder it belongs to, then it is processed like any
 *    mail attachment; without any placeholder (an old case) it becomes a mail document of its own. Never handed to finance (mail-fields.js).
 *  - at most 5 files per run, the rest at the next tick.
 *  - an error row of a mail file (a part, a reading that failed) is tried again by the same step.
 *  - a placeholder older than 24 hours without a file goes to „Zu prüfen“: the attachment did not arrive.
 */
const { getDb } = require('./db');
const documents = require('./documents');
const gateway = require('./gateway');
const intake = require('./intake');
const mailIntake = require('./mail-intake');

const FOLDER = 'application/vnd.google-apps.folder';
const DAY_MS = 24 * 3600_000;
const MAX_FILES = 5;
const NOT_ARRIVED = 'Anhang aus Mail nicht angekommen';

async function run(email) {
  const w = intake.watchOf(email); const result = {};
  const has = getDb().prepare("SELECT 1 FROM documents WHERE owner = ? AND mail_id <> '' LIMIT 1").get(email);
  if (!w?.inbox_id || !has || intake.active.has(email)) return result;
  intake.active.add(email);
  try {
    const stale = new Date(Date.now() - DAY_MS).toISOString();
    for (const d of getDb().prepare("SELECT id FROM documents WHERE owner = ? AND drive_id LIKE 'pending:%' AND status = 'error' AND created_at < ?").all(email, stale)) {
      documents.update(d.id, { status: 'review', problem: NOT_ARRIVED }); documents.addHint(d.id, NOT_ARRIVED);
    }
    const user = { email, role: w.role }; let handled = 0;
    await mailIntake.inMailFolder(email, w, async (folder) => {
      const wm = { ...w, inbox_id: folder };
      const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: folder, pageSize: 200, format: 'json' }));
      for (const f of (list.files || []).filter((x) => x.mimeType !== FOLDER)) {
        const known = documents.byDrive(f.id);
        if (known && known.status !== 'error') continue;
        if (handled >= MAX_FILES) break; // the rest at the next tick
        handled += 1;
        const mine = known || documents.pendingByKey(email, /^([0-9a-f]{16})_/.exec(f.name)?.[1]); // handle() takes a placeholder over by the name prefix
        const mail = mine ? null : { id: `orphan:${f.id}`, part: `orphan:${f.id}`, url: '', subject: '', from: '' }; // an old case: still a mail document, never finance
        await intake.handle(user, wm, f, result, mail ? { mail } : {});
      }
    });
  } catch (e) { result.problem = e.message; } finally { intake.active.delete(email); }
  return result;
}

module.exports = { run, NOT_ARRIVED };
