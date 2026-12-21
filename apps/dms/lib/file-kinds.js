'use strict';
/**
 * What may be uploaded in the DMS (22.12.2026): PDF, JPG, PNG, HEIC/HEIF, WebP, TIFF. The kind is read from the first bytes of the content,
 * never from the name or the type the browser sends. The name is cleaned (NFC, no path, no control characters) and gets the extension of the kind.
 */
const MAX_NAME = 150;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif']);
const KINDS = {
  pdf: { mime: 'application/pdf', exts: ['pdf'] },
  jpeg: { mime: 'image/jpeg', exts: ['jpg', 'jpeg'] },
  png: { mime: 'image/png', exts: ['png'] },
  heic: { mime: 'image/heic', exts: ['heic', 'heif'] },
  webp: { mime: 'image/webp', exts: ['webp'] },
  tiff: { mime: 'image/tiff', exts: ['tif', 'tiff'] },
};

/** Buffer → { mime, exts } | null */
function sniff(b) {
  const at = (from, to) => b.subarray(from, to).toString('latin1');
  if (at(0, 4) === '%PDF') return KINDS.pdf;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return KINDS.jpeg;
  if (b.subarray(0, 4).toString('hex') === '89504e47') return KINDS.png;
  if (at(4, 8) === 'ftyp' && HEIC_BRANDS.has(at(8, 12))) return KINDS.heic;
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return KINDS.webp;
  if (['49492a00', '4d4d002a'].includes(b.subarray(0, 4).toString('hex'))) return KINDS.tiff;
  return null;
}

/** raw name (already URL-decoded) + kind → a safe file name that ends in an extension of the kind */
function cleanName(raw, kind) {
  const name = String(raw || '').normalize('NFC').replace(/[\u0000-\u001f\u007f\\/]/g, '-').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
  const m = /\.([A-Za-z]{2,5})$/.exec(name); const ext = m && kind.exts.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : kind.exts[0]; // a wrong extension is replaced, a right one lower case
  const base = (m ? name.slice(0, m.index) : name).replace(/^\.+/, '').trim().slice(0, MAX_NAME - ext.length - 1).trimEnd();
  return `${base || 'Upload'}.${ext}`;
}

module.exports = { sniff, cleanName, MAX_NAME };
