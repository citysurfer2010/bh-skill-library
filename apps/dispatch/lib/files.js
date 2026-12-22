'use strict';
/** The PDFs of a shipment in DATA_DIR/files. The gateway takes 16 MB per request, so a file is at most 4 MB and all together 8 MB. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PDFDocument } = require('pdf-lib');
const { FILES_DIR } = require('./config');
const { fail } = require('./errors');

const MAX_FILE = 4 * 1024 * 1024;
const MAX_TOTAL = 8 * 1024 * 1024;
const MAX_COUNT = 5;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function cleanName(name) {
  const base = String(name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\"<>|:*?]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '').slice(0, 100).trim();
  return `${base || 'Dokument'}.pdf`;
}

/** bytes → { name, bytes, size, pages, sha256 }; throws with a message for the person. */
async function inspect(name, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw fail(`„${cleanName(name)}“ ist kein PDF`);
  if (bytes.length > MAX_FILE) throw fail(`„${cleanName(name)}“ ist größer als 4 MB`, 413);
  let pages;
  try { pages = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount(); } catch { throw fail(`„${cleanName(name)}“ ist nicht lesbar (beschädigt oder verschlüsselt)`); }
  return { name: cleanName(name), bytes, size: bytes.length, pages, sha256: sha256(bytes) };
}

function store(bytes) {
  fs.mkdirSync(FILES_DIR, { recursive: true });
  const file = `${crypto.randomBytes(12).toString('hex')}.pdf`;
  fs.writeFileSync(path.join(FILES_DIR, file), bytes, { flag: 'wx' });
  return file;
}
const remove = (file) => fs.rmSync(path.join(FILES_DIR, path.basename(file)), { force: true });
const pathOf = (a) => path.join(FILES_DIR, path.basename(a.file));

/** The bytes exactly as they were checked; a changed or missing file is never sent. */
function read(a) {
  let bytes;
  try { bytes = fs.readFileSync(pathOf(a)); } catch { throw fail(`Die Datei „${a.name}“ fehlt`, 409); }
  if (sha256(bytes) !== a.sha256) throw fail(`Die Datei „${a.name}“ wurde verändert und wird nicht gesendet`, 409);
  return bytes;
}

module.exports = { inspect, store, remove, read, pathOf, cleanName, sha256, MAX_FILE, MAX_TOTAL, MAX_COUNT };
