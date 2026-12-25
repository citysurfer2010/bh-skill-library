'use strict';
/**
 * What a broken run leaves behind (21.12.2026). At the start: a document whose processing was cut off (status „new“, only the takeover
 * „import“ waits in that status on purpose) becomes an error row and is read again, without counting a try. In the regular run: an error
 * row older than a day whose file is no longer in one of the folders that are read is looked up in Drive: already where it belongs
 * it is finished, else it waits for a person with the reason.
 */
const { getDb } = require('./db');
const documents = require('./documents');
const gateway = require('./gateway');
const filing = require('./filing');
const drop = require('./drop-folders');
const links = require('./links');

const DAY_MS = 24 * 3600_000;
const INTERRUPTED = 'Verarbeitung unterbrochen';

function interrupted() {
  // a half made adopted document (lib/adopt.js) goes: the next call adopts the file anew
  getDb().prepare("DELETE FROM documents WHERE status = 'error' AND source_ref LIKE 'adopt:%' AND folder_path = ''").run();
  return Number(getDb().prepare("UPDATE documents SET status = 'error', problem = ?, main_cat = NULL, text_excerpt = '' WHERE status = 'new' AND channel <> 'import'").run(INTERRUPTED).changes);
}

async function lost(email, watch) {
  const before = new Date(Date.now() - DAY_MS).toISOString();
  const rows = getDb().prepare("SELECT id FROM documents WHERE owner = ? AND status = 'error' AND drive_id NOT LIKE 'pending:%' AND channel <> 'import' AND updated_at < ? LIMIT 10").all(email, before);
  if (!rows.length) return 0;
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: watch.inbox_id, pageSize: 200, format: 'json' }));
  const drops = (list.files || []).filter((f) => f.mimeType === 'application/vnd.google-apps.folder' && [drop.MAIL_FOLDER, drop.UPLOAD_FOLDER].includes(f.name));
  const read = new Set([watch.inbox_id, ...drops.map((f) => f.id)]); // the folders whose files are still read
  let settled = 0;
  for (const { id } of rows) {
    const d = documents.get(id);
    let file; try { file = JSON.parse(await gateway.callTool(email, 'google_drive_get_file_metadata', { fileId: d.drive_id, format: 'json' })); } catch (e) { if (!/404|not found/i.test(e.message)) continue; }
    if (file?.parents?.some((p) => read.has(p))) continue; // its folder run takes it up
    const target = file && d.main_cat ? await filing.target(email, watch, { ...d, links: links.list(d.id) }) : {};
    if (target.id && file.parents?.includes(target.id)) documents.update(d.id, { status: 'filed', problem: '', folder_id: target.id, folder_path: target.path });
    else documents.update(d.id, { status: 'review', problem: file ? 'Datei liegt nicht mehr im Eingang, bitte prüfen' : 'Datei in Drive nicht gefunden' });
    settled += 1;
  }
  return settled;
}

module.exports = { interrupted, lost, INTERRUPTED };
