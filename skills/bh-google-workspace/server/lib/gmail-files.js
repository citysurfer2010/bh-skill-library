'use strict';
/** Attachments handed to a mail tool: inline base64, a guarded local path or a Drive file (Google files as PDF). */
const { readGuarded } = require('./local-file-guard.cjs');
const drive = require('./drive-bytes.js');

const TOTAL = 24 * 1024 * 1024;

/** → [{ filename, mimeType, content }]; throws with a message for the caller. */
async function filesOf(attachments) {
  const files = [];
  for (const a of attachments || []) {
    if (a.driveFileId) { const f = await drive.driveFile(a.driveFileId, a.filename); files.push({ ...f, content: f.content.toString('base64') }); continue; }
    files.push({ filename: a.filename || (a.localPath || '').split('/').pop(), mimeType: a.mimeType, content: a.content || (a.localPath ? readGuarded(a.localPath).toString('base64') : '') });
  }
  if (files.some((f) => !f.content)) throw new Error('Anhang ohne Inhalt');
  if (files.reduce((n, f) => n + f.content.length * 0.75, 0) > TOTAL) throw new Error('Die Anhänge sind zusammen größer als 24 MB');
  return files;
}

/** Schema of one attachment, shared by the mail tools. */
const ATTACHMENT = { type: 'object', properties: { filename: { type: 'string' }, mimeType: { type: 'string' }, content: { type: 'string', description: 'base64' }, localPath: { type: 'string' }, driveFileId: { type: 'string', description: 'A file in Google Drive, e.g. a letter or its PDF; Google Docs/Sheets are attached as PDF' } } };

module.exports = { filesOf, ATTACHMENT };
