'use strict';
/** For apps (Zottel's letter card), not for the chat: a Drive file as PDF bytes in base64. Google Docs are exported as PDF. */
const { driveFile } = require('../../lib/drive-bytes.js');
const { okJson, err } = require('../../lib/gapi.js');

module.exports = { name: 'drive.pdfBytes', description: 'Internal for apps: returns a Drive file as PDF in base64 (Google Docs exported). Do not use in a chat answer.', inputSchema: { type: 'object', required: ['fileId'], properties: { fileId: { type: 'string' } } },
  handler: async ({ fileId }) => {
    try {
      const f = await driveFile(fileId);
      if (f.mimeType !== 'application/pdf') return err('Diese Datei ist kein PDF und lässt sich nicht als PDF ausgeben');
      return okJson({ filename: f.filename, size: f.content.length, base64: f.content.toString('base64') });
    } catch (e) { return err(e.message); }
  } };
