'use strict';
/** drive.pdfBytes (21.12.2026): PDFs always, photos only when the app asks for them (images: true). */
const test = require('node:test');
const assert = require('node:assert/strict');
const bytes = require('../lib/drive-bytes.js');

const files = { PDF0000001: { filename: 'r.pdf', mimeType: 'application/pdf' }, JPG0000001: { filename: 'foto.jpg', mimeType: 'image/jpeg' }, HEIC000001: { filename: 'IMG.HEIC', mimeType: 'image/heic' }, TIFF000001: { filename: 'scan.tif', mimeType: 'image/tiff' }, DOCX000001: { filename: 'a.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } };
bytes.driveFile = async (id) => ({ ...files[id], content: Buffer.from('x') });
const tool = require('../tools/drive/pdf-bytes.js');
const out = async (a) => { const r = await tool.handler(a); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };

test('a PDF comes with its type, a photo only with images: true, HEIC never', async () => {
  assert.equal((await out({ fileId: 'PDF0000001' })).mimeType, 'application/pdf');
  assert.match((await out({ fileId: 'JPG0000001' })).error, /kein PDF/);
  const photo = await out({ fileId: 'JPG0000001', images: true });
  assert.deepEqual([photo.mimeType, photo.filename, photo.base64], ['image/jpeg', 'foto.jpg', Buffer.from('x').toString('base64')]);
  assert.equal((await out({ fileId: 'HEIC000001', images: true })).mimeType, 'image/heic', 'iPhone photos too; the app makes a PDF of them');
  assert.match((await out({ fileId: 'HEIC000001' })).error, /kein PDF/);
});

test('scans as TIFF come with images: true (regression 21.12.2026: TIFF uploads in the DMS failed)', async () => {
  assert.equal((await out({ fileId: 'TIFF000001', images: true })).mimeType, 'image/tiff');
  assert.match((await out({ fileId: 'TIFF000001' })).error, /kein PDF/);
  assert.match((await out({ fileId: 'DOCX000001', images: true })).error, /weder PDF noch Foto/);
});
