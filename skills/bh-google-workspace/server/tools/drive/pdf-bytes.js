'use strict';
/**
 * For apps (Zottel's letter card, invoice folder), not for the chat: a Drive file as PDF bytes in base64. Google Docs are
 * exported as PDF. With images: true also photos (JPG, PNG, WebP) as they are, e.g. a photographed invoice (21.12.2026).
 */
const IMAGES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const driveBytes = require('../../lib/drive-bytes.js');
const { okJson, err } = require('../../lib/gapi.js');

module.exports = { name: 'drive.pdfBytes', description: 'Internal for apps: returns a Drive file as PDF in base64 (Google Docs exported); with images=true also JPG/PNG/WebP. Do not use in a chat answer.', inputSchema: { type: 'object', required: ['fileId'], properties: { fileId: { type: 'string' }, images: { type: 'boolean' } } },
  handler: async ({ fileId, images }) => {
    try {
      const f = await driveBytes.driveFile(fileId);
      if (f.mimeType !== 'application/pdf' && !(images && IMAGES.has(f.mimeType))) return err(images ? 'Diese Datei ist weder PDF noch Foto (JPG, PNG, WebP)' : 'Diese Datei ist kein PDF und lässt sich nicht als PDF ausgeben');
      return okJson({ filename: f.filename, mimeType: f.mimeType, size: f.content.length, base64: f.content.toString('base64') });
    } catch (e) { return err(e.message); }
  } };
