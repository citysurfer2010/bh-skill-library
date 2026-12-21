'use strict';
/** A file of the person's Drive as the intake reads it, and whether the DMS has it already. */
const crypto = require('crypto');
const transfer = require('./drive-transfer');
const documents = require('./documents');
const imagePdf = require('./image-pdf');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** The file from Drive as PDF (photos, also HEIC, converted; Google Docs exported). fileId: set when Drive holds exactly these bytes. */
async function load(user, f) {
  const raw = await transfer.get(user.email, f.id);
  const photo = imagePdf.isPhoto(raw.mimeType);
  const { bytes } = raw;
  const pdf = photo ? await imagePdf.toPdf(bytes, raw.mimeType) : bytes;
  return { pdf, photo, name: photo ? imagePdf.pdfName(f.name) : f.name, hash: sha256(bytes), mime: raw.mimeType, fileId: raw.stored && !photo ? f.id : null };
}

/** The document of this person that already has this file, with a hint on it; null when the file is new. */
function duplicateOf(f, hash, owner) {
  const dup = documents.byHash(hash, owner) || documents.byOriginKey(owner, hash.slice(0, 16)); // also a part of this file when it was split and the original row is gone
  if (!dup || dup.drive_id === f.id || dup.original_id === f.id) return null;
  documents.addHint(dup.id, `Gleiche Datei nochmals eingegangen: ${f.name} (Drive ${f.id})`);
  return dup;
}

module.exports = { load, duplicateOf, sha256 };
