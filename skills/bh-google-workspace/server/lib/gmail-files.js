'use strict';
/** Attachments handed to a mail tool: inline base64 or a guarded local path. */
const { readGuarded } = require('./local-file-guard.cjs');

/** → [{ filename, mimeType, content }]; throws with a message for the caller. */
function filesOf(attachments) {
  const files = (attachments || []).map((a) => ({ filename: a.filename || (a.localPath || '').split('/').pop(), mimeType: a.mimeType, content: a.content || (a.localPath ? readGuarded(a.localPath).toString('base64') : '') }));
  if (files.some((f) => !f.content)) throw new Error('Anhang ohne Inhalt');
  return files;
}

module.exports = { filesOf };
