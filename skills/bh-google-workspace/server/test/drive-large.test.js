'use strict';
/** Large files (21.12.2026): upload in parts, a broken part, foreign session addresses, ranges, reading by file id with one cached file. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'large-'));
const auth = require('../lib/auth.js'); auth.getAccessToken = async () => 'token';
const driveUpload = require('../lib/drive-upload.js');
const driveBytes = require('../lib/drive-bytes.js');
const driveCache = require('../lib/drive-cache.js');
const { TOOLS } = require('../tools/index.js');

const data = (r) => { assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };
const call = (name, a) => TOOLS[name].handler(a);
const SESSION = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc';
const got = []; const sent = []; let broken = 0;
driveUpload.http.send = async (url, { method, headers, body }) => {
  sent.push([url, method, headers['Content-Range']]);
  if (method === 'POST') return { status: 200, headers: { location: SESSION }, body: '' };
  const range = /bytes (\d+)-(\d+)\/(\d+)|bytes \*\/(\d+)/.exec(headers['Content-Range']);
  const have = () => got.reduce((n, b) => n + b.length, 0); const total = Number(range[3] || range[4]);
  if (range[1] !== undefined) {
    if (broken === 1) { broken = 0; got.push(body.subarray(0, 256 * 1024)); throw new Error('Verbindung weg'); } // only the beginning arrived
    assert.equal(Number(range[1]), have()); got.push(body);
  }
  return have() >= total ? { status: 200, headers: {}, body: JSON.stringify({ id: 'F123456789', webViewLink: 'https://drive.google.com/file/d/F123456789/view' }) } : { status: 308, headers: { range: `bytes=0-${have() - 1}` }, body: '' };
};

test('upload in parts, a broken part is continued where Google stands', async () => {
  const file = Buffer.alloc(13 * 1024 * 1024 + 5, 7); got.length = 0; broken = 1;
  const { session } = data(await call('drive.uploadLarge', { action: 'start', fileName: 'scan.pdf', parentId: 'ORDNER12345', mimeType: 'application/pdf', size: file.length }));
  let offset = 0; let r;
  for (let i = 0; i < 10; i++) {
    r = data(await call('drive.uploadLarge', { action: 'part', session, offset, total: file.length, base64: file.subarray(offset, offset + driveUpload.MAX_PART).toString('base64') }));
    if (r.id) break;
    offset = r.next;
  }
  assert.equal(r.id, 'F123456789'); assert.ok(Buffer.concat(got).equals(file));
  assert.ok(sent.some(([, , range]) => range === `bytes */${file.length}`), 'the state was asked');
});

test('foreign session addresses and wrong parts are refused before anything is sent', async () => {
  const before = sent.length; const part = { action: 'part', offset: 0, total: 3, base64: Buffer.from('abc').toString('base64') };
  for (const session of ['https://evil.beispiel.de/upload/drive/v3/files?upload_id=a', 'http://www.googleapis.com/upload/drive/v3/files?upload_id=a', 'https://www.googleapis.com/drive/v3/files/x?upload_id=a',
    'https://www.googleapis.com:444/upload/drive/v3/files?upload_id=a', 'https://x@www.googleapis.com/upload/drive/v3/files?upload_id=a', 'https://www.googleapis.com/upload/drive/v3/files', 'nix']) {
    const r = await call('drive.uploadLarge', { ...part, session }); assert.match(r.content[0].text, /Ungültige Upload-Sitzung/, session);
  }
  assert.match((await call('drive.uploadLarge', { ...part, session: SESSION, total: 10_000_000 })).content[0].text, /256 KiB/);
  assert.equal(sent.length, before);
});

test('pdfBytes by range and files.text by file id: fetched once, a protected drive is refused', async () => {
  const pdf = Buffer.from('%PDF-1.4 x'); let fetched = 0; const real = { ...driveBytes };
  driveBytes.meta = async () => ({ name: 'scan.pdf', mimeType: 'application/pdf', size: String(pdf.length), md5Checksum: 'm1' });
  driveBytes.driveRange = async (_id, _m, offset, length) => pdf.subarray(offset, offset + length);
  driveBytes.driveFile = async () => { fetched += 1; return { content: pdf }; };
  try {
    const r = data(await call('drive.pdfBytes', { fileId: 'F123456789', offset: 2, length: 4 }));
    assert.deepEqual([r.size, Buffer.from(r.base64, 'base64').toString()], [pdf.length, 'DF-1']);
    assert.equal((await driveCache.read('F123456789')).content, pdf); await driveCache.read('F123456789'); assert.equal(fetched, 1);
    driveBytes.meta = async () => ({ name: 'a.docx', mimeType: 'application/zip', size: '1' });
    assert.match((await call('files.text', { fileId: 'F123456789' })).content[0].text, /Nur PDF und Bilder/);
    driveBytes.meta = async () => ({ name: 'a.pdf', mimeType: 'application/pdf', size: String(31 * 1024 * 1024) });
    assert.match((await call('files.text', { fileId: 'F123456789' })).content[0].text, /größer als 30 MB/);
  } finally { Object.assign(driveBytes, real); driveCache.drop(); }
});
