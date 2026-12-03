'use strict';
const { err, ok } = require('../../lib/gapi.js');
const { fileText } = require('../../lib/file-text.js');

const MAX_BASE64 = 14_500_000;
const MAX_TEXT = 60_000;

module.exports = { name: 'files.text', description: 'Extracts the text of a file handed over as base64 (used by apps for uploads): PDF, scans, images, Word, Excel, text. Nothing is stored.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'File name with extension' }, base64: { type: 'string' } }, required: ['name', 'base64'] },
  handler: async ({ name, base64 }) => {
  if (typeof base64 !== 'string' || base64.length > MAX_BASE64) return err('Datei fehlt oder ist zu groß');
  try {
    const { text } = await fileText(Buffer.from(base64, 'base64'), { name: String(name) });
    return text ? ok(text.slice(0, MAX_TEXT)) : err('In der Datei wurde kein Text gefunden');
  } catch (e) { return err(e.message); }},
};
