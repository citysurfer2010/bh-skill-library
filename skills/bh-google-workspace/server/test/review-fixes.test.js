'use strict';
/** Review 21.12.2026: mixed PDFs (text and scanned pages), many tags without end in a mail, the temporary Doc is removed on a second try. */
const test = require('node:test');
const assert = require('node:assert/strict');
const ocr = require('../lib/pdf-ocr.js');

const LAYER = `${'Anschreiben mit genug Text. '.repeat(6)}\f\f  \fLetzte Seite mit genug Text darauf.\f`;
let scanned = [];
ocr.run = async () => Buffer.from(LAYER);
ocr.ocrPdfPage = async (_b, p) => { scanned.push(p); return p === 2 ? 'Heizkostenabrechnung 2025 aus dem Scan' : ''; };
const { fileText } = require('../lib/file-text.js');
const { cleanHtml } = require('../lib/mail-html.js');

test('pages of a text PDF without text are read by OCR; a page empty after OCR counts as read', async () => {
  const r = await fileText(Buffer.from('x'), { name: 'a.pdf' });
  assert.deepEqual([scanned, r.totalPages, r.nextPage], [[2, 3], 4, null]);
  assert.match(r.text, /Seite 2:\nHeizkostenabrechnung 2025[\s\S]*Seite 3:\n\n?[\s\S]*Seite 4:\nLetzte Seite/);
});

test('a scanned page that cannot be read now is the next page, not skipped', async () => {
  const real = ocr.ocrPdfPage; ocr.ocrPdfPage = async (_b, p) => { if (p === 3) throw new Error('zu langsam'); return 'aus dem Scan'; };
  try {
    const r = await fileText(Buffer.from('x'), { name: 'a.pdf' });
    assert.equal(r.nextPage, 3); assert.doesNotMatch(r.text, /Seite 3:/);
    await assert.rejects(fileText(Buffer.from('x'), { name: 'a.pdf', fromPage: 3 }), /zu langsam/);
  } finally { ocr.ocrPdfPage = real; }
});

test('40.000 tags without end are cleaned in under a second', () => {
  for (const tag of ['<svg>', '<iframe>', '<object>', '<p>']) {
    const from = Date.now(); cleanHtml(`${tag}x`.repeat(40_000));
    assert.ok(Date.now() - from < 1000, `${tag} ${Date.now() - from} ms`);
  }
});
