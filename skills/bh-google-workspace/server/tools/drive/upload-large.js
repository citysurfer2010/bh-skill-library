'use strict';
const driveUpload = require('../../lib/drive-upload.js');
const { okJson, err } = require('../../lib/gapi.js');
const { toBlockSet, refuseProtectedFile } = require('../../lib/protected-drives.js');

module.exports = { name: 'drive.uploadLarge', description: 'Internal for apps: uploads a large binary file to Drive in parts. action "start" {fileName, parentId, mimeType, size} → {session}; action "part" {session, offset, total, base64} (at most 6 MB, all but the last a multiple of 256 KiB) → {done:false,next} or, with the last part, the file {id, webViewLink, …}.',
  inputSchema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['start', 'part'] }, fileName: { type: 'string' }, parentId: { type: 'string' }, mimeType: { type: 'string' }, size: { type: 'integer' }, session: { type: 'string' }, offset: { type: 'integer' }, total: { type: 'integer' }, base64: { type: 'string' } } },
  handler: async ({ action, _blockProtectedDrives, ...a }) => {
    try {
      if (action === 'part') return okJson(await driveUpload.part(a));
      if (action !== 'start') return err('action ist start oder part');
      const refused = await refuseProtectedFile(a.parentId, toBlockSet(_blockProtectedDrives));
      return refused || okJson(await driveUpload.start(a));
    } catch (e) { return err(e.message); }
  } };
