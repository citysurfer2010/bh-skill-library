'use strict';
/** Photos and scans become PDFs (regression 21.12.2026: TIFF was refused by the Drive tool and multi-page TIFF lost all but page 1). */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const imagePdf = require('../lib/image-pdf.js');

const picture = (color, w = 300, h = 400) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const pagesOf = async (buf) => (await PDFDocument.load(buf)).getPages();

test('a single-page TIFF becomes a one-page PDF', async () => {
  const tif = await sharp(await picture('#ff0000')).tiff().toBuffer();
  assert.ok(imagePdf.isPhoto('image/tiff'));
  const pages = await pagesOf(await imagePdf.toPdf(tif, 'image/tiff'));
  assert.equal(pages.length, 1);
});

test('a multi-page TIFF (scanner, fax) keeps every page, in order and with its own shape', async () => {
  const tif = await sharp([await picture('#ff0000'), await picture('#00ff00'), await picture('#0000ff')], { join: { animated: true } }).tiff().toBuffer();
  assert.equal((await sharp(tif).metadata()).pages, 3, 'test file has three pages');
  const pages = await pagesOf(await imagePdf.toPdf(tif, 'image/tiff'));
  assert.equal(pages.length, 3);
  for (const p of pages) assert.ok(Math.abs(p.getHeight() / p.getWidth() - 400 / 300) < 0.01, 'portrait page as wide as A4');
});

test('JPG, PNG and WebP stay one page; the name becomes .pdf', async () => {
  const png = await picture('#123456', 400, 300);
  for (const [buf, mime] of [[png, 'image/png'], [await sharp(png).jpeg().toBuffer(), 'image/jpeg'], [await sharp(png).webp().toBuffer(), 'image/webp']]) {
    const pages = await pagesOf(await imagePdf.toPdf(buf, mime));
    assert.equal(pages.length, 1, mime);
    assert.ok(pages[0].getHeight() < pages[0].getWidth(), `${mime} landscape stays landscape`);
  }
  assert.equal(imagePdf.pdfName('Scan 0001.TIFF'), 'Scan 0001.pdf');
  assert.equal(imagePdf.pdfName('fax.tif'), 'fax.pdf');
});

test('not a picture: no PDF conversion', () => {
  assert.equal(imagePdf.isPhoto('application/pdf'), false);
  assert.equal(imagePdf.isPhoto('application/msword'), false);
});
