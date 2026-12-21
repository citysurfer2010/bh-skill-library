'use strict';
/**
 * For apps (Zottel's letter card, invoice folder), not for the chat: a Drive file as PDF bytes in base64. Google Docs are
 * exported as PDF. With images: true also photos (JPG, PNG, WebP, iPhone HEIC) as they are, e.g. a photographed invoice (21.12.2026).
 */
const IMAGES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff']); // HEIC: iPhone photos, TIFF: scanner/fax (also multi-page); the app turns them into PDF
const driveBytes = require('../../lib/drive-bytes.js');
const { okJson, err } = require('../../lib/gapi.js');

const MAX_RANGE = 6 * 1024 * 1024;

module.exports = { name: 'drive.pdfBytes', description: 'Internal for apps: returns a Drive file as PDF in base64 (Google Docs exported); with images=true also JPG/PNG/WebP/HEIC/TIFF. With length (at most 6 MB) only that range from offset, size = the whole file (up to 30 MB; Google Docs always come whole). Do not use in a chat answer.',
  inputSchema: { type: 'object', required: ['fileId'], properties: { fileId: { type: 'string' }, images: { type: 'boolean' }, offset: { type: 'integer' }, length: { type: 'integer' } } },
  handler: async ({ fileId, images, offset = 0, length }) => {
    const refusal = (mimeType) => (mimeType === 'application/pdf' || (images && IMAGES.has(mimeType)) ? null
      : err(images ? 'Diese Datei ist weder PDF noch Foto oder Scan (JPG, PNG, WebP, HEIC, TIFF)' : 'Diese Datei ist kein PDF und lässt sich nicht als PDF ausgeben'));
    try {
      const m = length ? await driveBytes.meta(fileId) : null;
      if (m && !m.google) {
        const refused = refusal(m.mimeType);
        if (refused) return refused;
        const chunk = await driveBytes.driveRange(fileId, m, offset, Math.min(length, MAX_RANGE));
        return okJson({ filename: m.name, mimeType: m.mimeType, size: Number(m.size), offset, md5: m.md5Checksum, base64: chunk.toString('base64') });
      }
      const f = await driveBytes.driveFile(fileId);
      return refusal(f.mimeType) || okJson({ filename: f.filename, mimeType: f.mimeType, size: f.content.length, base64: f.content.toString('base64') });
    } catch (e) { return err(e.message); }
  } };
