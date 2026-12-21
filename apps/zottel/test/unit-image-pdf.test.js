'use strict';
/** Photos become one-page PDFs (21.12.2026): JPG/PNG/WebP and iPhone HEIC; invented invoice picture. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const imagePdf = require('../lib/image-pdf');

test('an iPhone photo (HEIC) becomes a PDF page as wide as A4, upright, aspect kept', async () => {
  const pdf = await imagePdf.toPdf(fs.readFileSync(path.join(__dirname, 'fixtures/rechnung.heic')), 'image/heic');
  const doc = await PDFDocument.load(pdf);
  const { width, height } = doc.getPage(0).getSize();
  assert.equal(doc.getPageCount(), 1);
  assert.equal(Math.round(width), 595); assert.equal(Math.round(height), Math.round(595.28 * 800 / 600));
});

test('PNG with transparency gets a white page; a sideways JPG is turned by its EXIF', async () => {
  const png = await sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const p = await PDFDocument.load(await imagePdf.toPdf(png, 'image/png'));
  assert.equal(Math.round(p.getPage(0).getSize().height), Math.round(595.28 / 2));
  const turned = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#ffffff' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const q = await PDFDocument.load(await imagePdf.toPdf(turned, 'image/jpeg'));
  assert.ok(q.getPage(0).getSize().height > 595, 'portrait after turning');
});

test('names and types', () => {
  assert.equal(imagePdf.pdfName('IMG_1234.HEIC'), 'IMG_1234.pdf');
  assert.equal(imagePdf.pdfName('Rechnung Zahnarzt.jpeg'), 'Rechnung Zahnarzt.pdf');
  assert.ok(imagePdf.isPhoto('image/HEIC') && imagePdf.isPhoto('image/webp') && !imagePdf.isPhoto('application/pdf'));
});
