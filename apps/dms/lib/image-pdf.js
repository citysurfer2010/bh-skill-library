'use strict';
/**
 * Photos become PDFs (21.12.2026): an invoice photographed into the Drive folder is handed to the finance app as a PDF and
 * kept as a PDF in Drive. iPhone photos (HEIC/HEIF, HEVC) are decoded with heic-decode (WebAssembly; the sharp build cannot
 * read HEVC). The picture is turned upright (EXIF), at most 2400 px on the long side, JPEG inside a page as wide as A4.
 * Multi-page TIFF (scanner, fax) becomes one PDF page per TIFF page, at most MAX_PAGES (21.12.2026; before only page 1).
 */
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');

const HEIC = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);
const PHOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/tiff', ...HEIC]);
const isPhoto = (mime) => PHOTO.has(String(mime || '').toLowerCase());
const A4_WIDTH = 595.28;
const MAX_PAGES = 100;
const TIFF = 'image/tiff';

async function decode(buffer, mime, page = 0) {
  if (!HEIC.has(String(mime).toLowerCase())) return sharp(buffer, { failOn: 'none', page }).rotate();
  const { default: heicDecode } = await import('heic-decode').catch(() => ({ default: require('heic-decode') }));
  const { width, height, data } = await heicDecode({ buffer });
  return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } }); // HEIC is stored upright
}

/** Number of pages: TIFF can hold several (scanner, fax), every other photo is one. */
async function pageCount(buffer, mime) {
  if (String(mime).toLowerCase() !== TIFF) return 1;
  const { pages } = await sharp(buffer, { failOn: 'none' }).metadata();
  return Math.min(Math.max(pages || 1, 1), MAX_PAGES);
}

/** → PDF bytes (Buffer): one page per picture page. */
async function toPdf(buffer, mime) {
  const doc = await PDFDocument.create();
  const pages = await pageCount(buffer, mime);
  for (let i = 0; i < pages; i++) {
    const jpg = await (await decode(buffer, mime, i)).resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const img = await doc.embedJpg(jpg.data);
    const h = A4_WIDTH * (jpg.info.height / jpg.info.width);
    doc.addPage([A4_WIDTH, h]).drawImage(img, { x: 0, y: 0, width: A4_WIDTH, height: h });
  }
  return Buffer.from(await doc.save());
}

/** "IMG_1234.HEIC" → "IMG_1234.pdf" */
const pdfName = (name) => `${String(name || 'Foto').replace(/\.[a-z0-9]{2,5}$/i, '')}.pdf`;

module.exports = { toPdf, isPhoto, pdfName, HEIC, MAX_PAGES };
