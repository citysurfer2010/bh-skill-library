'use strict';
/** gmail.saveToDrive (15.12.2026): attachment into a Drive folder, check first, bytes stay on the server. */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');
const upload = require('../tools/drive/upload-file.js');

const PDF = Buffer.from('%PDF-1.4 Beispiel');
const message = { id: 'm1', payload: { headers: [{ name: 'Subject', value: 'Rechnung 4711' }, { name: 'From', value: 'Firma <rechnung@beispiel.de>' }], parts: [
  { mimeType: 'application/pdf', filename: 'R-4711.pdf', body: { attachmentId: 'A1', size: PDF.length } },
  { mimeType: 'image/png', filename: 'logo.png', body: { attachmentId: 'A2', size: 10 } },
] } };
const folders = { F2: { id: 'F2', name: '01_Rechnungen', mimeType: 'application/vnd.google-apps.folder', parents: ['F1'], webViewLink: 'https://drive/F2' }, F1: { id: 'F1', name: '07_Buchhaltung', mimeType: 'application/vnd.google-apps.folder', parents: [] }, D1: { id: 'D1', name: 'x.pdf', mimeType: 'application/pdf' } };
let existing = [];
const calls = [];
gapi.gapiJSON = async (method, url) => {
  calls.push(url);
  if (url.includes('/attachments/')) return { status: 200, data: { data: PDF.toString('base64url') } };
  if (url.includes('/messages/')) return { status: 200, data: message };
  if (url.includes('/files?q=')) return { status: 200, data: { files: existing } };
  const id = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
  return folders[id] ? { status: 200, data: folders[id] } : { status: 404, data: {} };
};
let uploaded = null;
upload.handler = async (a) => { uploaded = a; return { content: [{ type: 'text', text: JSON.stringify({ id: 'NEW', name: a.fileName, webViewLink: 'https://drive/NEW' }) }] }; };
const tool = require('../tools/gmail/save-to-drive.js');
const text = (r) => r.content[0].text;

test('check: shows folder path and name, saves nothing', async () => {
  uploaded = null;
  const r = JSON.parse(text(await tool.handler({ messageId: 'm1', filename: 'r-4711', folderId: 'F2', fileName: '261106_Firma_Rechnung 4711', check: true, format: 'json' })));
  assert.equal(r.folder, '07_Buchhaltung / 01_Rechnungen');
  assert.equal(r.fileName, '261106_Firma_Rechnung 4711.pdf');
  assert.equal(r.subject, 'Rechnung 4711'); assert.equal(r.exists, false); assert.equal(uploaded, null);
  assert.equal(calls.some((u) => u.includes('/attachments/')), false);
});

test('save: uploads the raw bytes as base64 into the folder', async () => {
  const out = text(await tool.handler({ messageId: 'm1', filename: 'R-4711', folderId: 'F2', fileName: 'Rechnung/4711.pdf' }));
  assert.equal(uploaded.parentId, 'F2'); assert.equal(uploaded.contentEncoding, 'base64');
  assert.deepEqual(Buffer.from(uploaded.content, 'base64'), PDF);
  assert.equal(uploaded.fileName, 'Rechnung 4711.pdf');
  assert.match(out, /Gespeichert: Rechnung 4711\.pdf\nOrdner: 07_Buchhaltung \/ 01_Rechnungen[\s\S]*Link: https:\/\/drive\/NEW/);
});

test('refuses unclear attachment, missing folder and non-folders; warns about same name', async () => {
  assert.match(text(await tool.handler({ messageId: 'm1', folderId: 'F2', check: true })), /Mehrere Anhänge passen/);
  assert.match(text(await tool.handler({ messageId: 'm1', filename: 'nichts', folderId: 'F2' })), /Vorhanden: R-4711\.pdf, logo\.png/);
  assert.equal((await tool.handler({ messageId: 'm1', filename: 'R-4711', folderId: 'D1' })).isError, true);
  assert.equal((await tool.handler({ messageId: 'm1', filename: 'R-4711', folderId: 'XX' })).isError, true);
  existing = [{ id: 'old', name: 'R-4711.pdf' }];
  assert.match(text(await tool.handler({ messageId: 'm1', filename: 'R-4711', folderId: 'F2', check: true })), /schon eine Datei mit diesem Namen/);
  existing = [];
});
