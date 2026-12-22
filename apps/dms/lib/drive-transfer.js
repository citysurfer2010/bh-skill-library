'use strict';
/**
 * Files into and out of Drive through the gateway, which takes at most 16 MB per request and has little memory: large files go in parts
 * (google_drive_uploadLarge, google_drive_pdfBytes with offset/length). Every upload and download of the DMS goes through here.
 */
const crypto = require('crypto');
const gateway = require('./gateway');

const LARGE = 8 * 1024 * 1024;
const PART = 6 * 1024 * 1024; // a multiple of 256 KiB, as Drive wants it
const TRIES = 3;
const call = async (email, name, args) => JSON.parse(await gateway.callTool(email, name, args));

/** → { id, webViewLink, … } of the new file */
async function put(email, { bytes, name, parentId, mime }) {
  if (bytes.length < LARGE) return call(email, 'google_drive_upload_file', { content: bytes.toString('base64'), contentEncoding: 'base64', fileName: name, parentId, mimeType: mime, format: 'json' });
  const { session } = await call(email, 'google_drive_uploadLarge', { action: 'start', fileName: name, parentId, mimeType: mime, size: bytes.length });
  let offset = 0; let stuck = 0;
  for (;;) {
    let r;
    try { r = await call(email, 'google_drive_uploadLarge', { action: 'part', session, offset, total: bytes.length, base64: bytes.subarray(offset, offset + PART).toString('base64') }); } catch (e) {
      if (++stuck >= TRIES) throw e;
      continue; // the same part again: Drive says how much it has, also when only the answer got lost
    }
    if (r.id) return r;
    stuck = r.next > offset ? 0 : stuck + 1;
    if (stuck >= TRIES) throw new Error('Hochladen kommt nicht voran');
    offset = r.next;
  }
}

/** → { bytes, mimeType, stored } of a PDF or photo in Drive; stored: these are the bytes of the file itself (not an export of a Google Doc).
 *  max: a larger file stops after the first part with code TOO_LARGE */
async function get(email, fileId, { max = 0 } = {}) {
  const parts = []; let got = 0; let r; let md5 = null;
  do {
    r = await call(email, 'google_drive_pdfBytes', { fileId, images: true, offset: got, length: PART });
    const part = Buffer.from(r.base64, 'base64');
    if (!part.length || (md5 && r.md5 !== md5)) throw new Error('Datei nicht vollständig geladen');
    if (max && r.size > max) throw Object.assign(new Error('Datei zu groß'), { code: 'TOO_LARGE' });
    md5 = r.md5 || null; parts.push(part); got += part.length;
  } while (r.offset !== undefined && got < r.size);
  const bytes = Buffer.concat(parts);
  if (md5 && crypto.createHash('md5').update(bytes).digest('hex') !== md5) throw new Error('Datei hat sich beim Laden geändert');
  return { bytes, mimeType: r.mimeType, stored: r.offset !== undefined };
}

module.exports = { put, get, LARGE, PART };
