'use strict';
/**
 * The two sub-folders of „DMS Eingang“ where files arrive that the folder run must not look at (22.12.2026): „Mail“ (Gmail attachments, mail-intake.js)
 * and „Upload“ (files uploaded in the DMS, upload-intake.js). Both are cleaned up by mail-cleanup.js. A file is named „<key>_<name>“ (key = first 16 hex of the
 * sha256 of the content), so a retry finds a file that arrived although the answer got lost, and a leftover finds its placeholder row.
 */
const { getDb } = require('./db');
const documents = require('./documents');
const gateway = require('./gateway');
const filing = require('./filing');

const MAIL_FOLDER = 'Mail';
const UPLOAD_FOLDER = 'Upload';
const FOLDER = 'application/vnd.google-apps.folder';

/** The file of this content key in the folder (it arrived although the answer got lost), not yet someone's: { id, name, webViewLink } | null */
async function arrived(email, folderId, key) {
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId, pageSize: 200, format: 'json' }));
  return (list.files || []).find((f) => f.mimeType !== FOLDER && f.name.startsWith(`${key}_`) && !documents.byDrive(f.id)) || null;
}

const making = new Map(); // two hand-overs at once must not make the folder twice: a file in the second one would never be seen

/** fn(folderId) in the sub-folder `name` of the person's inbox; if Drive says the folder is gone (deleted by hand), the remembered id goes and the folder is made again, once. */
async function inSubfolder(email, w, name, fn) {
  const get = () => {
    const k = `${email}/${w.inbox_id}/${name}`;
    if (!making.has(k)) making.set(k, filing.ensure(email, w.inbox_id, [name], `I:${w.inbox_id}`).finally(() => making.delete(k)));
    return making.get(k);
  };
  try { return await fn(await get()); } catch (e) {
    if (!/404|not ?found|nicht gefunden/i.test(e.message)) throw e;
    getDb().prepare('DELETE FROM folders WHERE user_email = ? AND path = ?').run(email, `I:${w.inbox_id}/${name}`);
    return fn(await get());
  }
}

module.exports = { arrived, inSubfolder, MAIL_FOLDER, UPLOAD_FOLDER, FOLDER };
