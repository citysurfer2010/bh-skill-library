'use strict';
/** Long PDFs come in parts and say which page is next (21.12.2026: scans ended at page 8 without a word). pdftotext and OCR faked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const ocr = require('../lib/pdf-ocr.js');

let digital = ''; let broken = 0; const read = [];
ocr.run = async () => Buffer.from(digital);
ocr.ocrPdfPage = async (_buf, p) => { read.push(p); if (p === broken) throw new Error('tesseract timeout'); return `Blatt ${p}`; };
const { fileText } = require('../lib/file-text.js');
const tool = require('../tools/files/text.js');
const call = async (a) => (await tool.handler({ name: 'scan.pdf', base64: 'eA==', ...a })).content[0].text;

test('a scan of 19 pages: 8 per call with absolute page numbers, then the rest', async () => {
  digital = '\f'.repeat(19); broken = 0;
  const first = await fileText(Buffer.from('x'), { name: 'scan.pdf' });
  assert.deepEqual([first.totalPages, first.nextPage], [19, 9]); assert.match(first.text, /^Seite 1:\nBlatt 1[\s\S]*Seite 8:\nBlatt 8$/);
  const last = JSON.parse(await call({ fromPage: 17, format: 'json' }));
  assert.deepEqual([last.totalPages, last.nextPage], [19, null]); assert.match(last.text, /^Seite 17:[\s\S]*Seite 19:\nBlatt 19$/);
  assert.match(await call({}), /Seite 8:\nBlatt 8\n\n\[Unvollständig: ab Seite 9 nicht gelesen, weiter mit fromPage=9\]$/);
  assert.doesNotMatch(await call({ fromPage: 17 }), /Unvollständig/);
});

test('a page that breaks is the next one; the first page of a call breaking is an error', async () => {
  digital = '\f'.repeat(5); broken = 3;
  const r = JSON.parse(await call({ format: 'json' })); assert.equal(r.nextPage, 3); assert.match(r.text, /Seite 2:\nBlatt 2$/);
  assert.match(await call({ fromPage: 3, format: 'json' }), /tesseract timeout/);
});

test('a long text PDF is cut at a page border, nothing is read by OCR', async () => {
  digital = [1, 2, 3].map((p) => `${p}`.repeat(25_000)).join('\f') + '\f'; read.length = 0;
  const a = JSON.parse(await call({ format: 'json' })); assert.deepEqual([a.totalPages, a.nextPage], [3, 3]); assert.ok(a.text.length <= 60_000);
  const b = JSON.parse(await call({ fromPage: 3, format: 'json' })); assert.equal(b.nextPage, null); assert.match(b.text, /^Seite 3:\n3{25000}$/);
  assert.equal(read.length, 0);
});
