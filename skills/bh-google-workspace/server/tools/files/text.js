'use strict';
const { err, ok, okJson } = require('../../lib/gapi.js');
const { fileText } = require('../../lib/file-text.js');
const driveCache = require('../../lib/drive-cache.js');
const { toBlockSet, refuseProtectedFile } = require('../../lib/protected-drives.js');

const MAX_BASE64 = 14_500_000;
const MAX_TEXT = 60_000;

module.exports = { name: 'files.text', description: 'Extracts the text of a file handed over as base64 (used by apps for uploads): PDF, scans, images, Word, Excel, text; or of a PDF or image in Drive (fileId, up to 30 MB). Nothing is stored. A long PDF comes in parts: the result names the page to continue with (fromPage).', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'File name with extension' }, base64: { type: 'string' }, fileId: { type: 'string', description: 'Instead of base64: a PDF or image in Drive' }, fromPage: { type: 'integer', description: 'PDF only: first page to read (default 1)' }, format: { type: 'string', enum: ['text', 'json'], description: 'json: { text, totalPages, nextPage }, nextPage null when nothing is missing' } }, required: [] },
  handler: async ({ name, base64, fileId, fromPage, format, _blockProtectedDrives }) => {
  if (!fileId && (!name || typeof base64 !== 'string' || base64.length > MAX_BASE64)) return err('Datei fehlt oder ist zu groß');
  try {
    const refused = fileId && await refuseProtectedFile(fileId, toBlockSet(_blockProtectedDrives));
    if (refused) return refused;
    const file = fileId ? await driveCache.read(fileId) : { content: Buffer.from(base64, 'base64') };
    const { text, totalPages = null, nextPage = null, unread } = await fileText(file.content, { name: String(name || file.name), mime: file.mimeType, fromPage, maxChars: MAX_TEXT });
    if (format === 'json') return okJson({ text: text.slice(0, MAX_TEXT), totalPages, nextPage, ...(unread ? { unread } : {}) });
    if (!text) return err('In der Datei wurde kein Text gefunden');
    return ok(`${text.slice(0, MAX_TEXT)}${unread ? `\n\n[Unvollständig: Seite ${unread.join(', ')} nicht gelesen]` : ''}${nextPage ? `\n\n[Unvollständig: ab Seite ${nextPage} nicht gelesen, weiter mit fromPage=${nextPage}]` : ''}`);
  } catch (e) { return err(e.message); }},
};
