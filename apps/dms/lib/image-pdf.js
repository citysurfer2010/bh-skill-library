'use strict';
/**
 * Photos become PDFs (21.12.2026): an invoice photographed into the Drive folder is handed to the finance app as a PDF and
 * kept as a PDF in Drive. iPhone photos (HEIC/HEIF, HEVC) are decoded with heic-decode (WebAssembly; the sharp build cannot
 * read HEVC). The picture is turned upright (EXIF), at most 2400 px on the long side, JPEG inside a page as wide as A4.
 */
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');

const HEIC = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);
const PHOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/tiff', ...HEIC]);
const isPhoto = (mime) => PHOTO.has(String(mime || '').toLowerCase());
const A4_WIDTH = 595.28;

async function decode(buffer, mime) {
  if (!HEIC.has(String(mime).toLowerCase())) return sharp(buffer, { failOn: 'none' }).rotate();
  const { default: heicDecode } = await import('heic-decode').catch(() => ({ default: require('heic-decode') }));
  const { width, height, data } = await heicDecode({ buffer });
  return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } }); // HEIC is stored upright
}

/** → PDF bytes (Buffer) of one page with the photo. */
async function toPdf(buffer, mime) {
  const jpg = await (await decode(buffer, mime)).resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(jpg.data);
  const h = A4_WIDTH * (jpg.info.height / jpg.info.width);
  doc.addPage([A4_WIDTH, h]).drawImage(img, { x: 0, y: 0, width: A4_WIDTH, height: h });
  return Buffer.from(await doc.save());
}

/** "IMG_1234.HEIC" → "IMG_1234.pdf" */
const pdfName = (name) => `${String(name || 'Foto').replace(/\.[a-z0-9]{2,5}$/i, '')}.pdf`;

module.exports = { toPdf, isPhoto, pdfName, HEIC };
