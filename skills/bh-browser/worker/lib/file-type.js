'use strict';
/** What a downloaded file is, judged by its content only, and a harmless file name for it. */
const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
const at = (b, from, text) => b.subarray(from, from + text.length).toString('latin1') === text;

/** → { mimeType, ext } for PDF and pictures, else null. */
function sniff(b) {
  if (at(b, 0, '%PDF-')) return { mimeType: 'application/pdf', ext: ['pdf'] };
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mimeType: 'image/png', ext: ['png'] };
  if (starts(b, 0xff, 0xd8, 0xff)) return { mimeType: 'image/jpeg', ext: ['jpg', 'jpeg'] };
  if (at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a')) return { mimeType: 'image/gif', ext: ['gif'] };
  if (starts(b, 0x49, 0x49, 0x2a, 0x00) || starts(b, 0x4d, 0x4d, 0x00, 0x2a)) return { mimeType: 'image/tiff', ext: ['tif', 'tiff'] };
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return { mimeType: 'image/webp', ext: ['webp'] };
  if (at(b, 4, 'ftyphei') || at(b, 4, 'ftypmif1')) return { mimeType: 'image/heic', ext: ['heic'] };
  return null;
}

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
/** Name from Content-Disposition, else from the address; the ending follows the content. */
function fileName(disposition, url, ext) {
  const cd = String(disposition || '');
  const star = cd.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  const plain = cd.match(/filename\s*=\s*"([^"]*)"|filename\s*=\s*([^;]+)/i);
  let name = star ? decode(star[1].trim()) : plain ? (plain[1] ?? plain[2]).trim() : '';
  if (!name) { try { name = decode(new URL(url).pathname.split('/').pop() || ''); } catch { name = ''; } }
  name = name.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^[.\s]+/, '').slice(-120) || 'dokument';
  return ext.includes(name.split('.').pop().toLowerCase()) && name.includes('.') ? name : `${name}.${ext[0]}`;
}

module.exports = { sniff, fileName };
