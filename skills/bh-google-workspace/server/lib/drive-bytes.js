'use strict';
/** A Drive file as bytes: Google Docs, Sheets and Slides as PDF, everything else as stored, also a single range of it. */
const https = require('https');
const { getAccessToken } = require('./auth.js');
const gapi = require('./gapi.js');

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_LARGE = 30 * 1024 * 1024; // for apps that fetch in ranges or read by file id
const tooLarge = (max) => new Error(`Die Datei ist größer als ${max / 1024 / 1024} MB`);

async function bytes(path, max, range) {
  const token = await getAccessToken();
  return new Promise((resolve, reject) => {
    https.request({ hostname: 'www.googleapis.com', path, headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) } }, (res) => {
      const parts = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > max) { res.destroy(); reject(tooLarge(max)); } else parts.push(c); });
      res.on('end', () => (res.statusCode === (range ? 206 : 200) ? resolve(Buffer.concat(parts)) : reject(new Error(`Drive antwortet ${res.statusCode}`))));
    }).on('error', reject).end();
  });
}

/** → the metadata of a file, with google: true for Docs, Sheets and Slides */
async function meta(fileId) {
  if (!/^[\w-]{10,}$/.test(String(fileId))) throw new Error('Ungültige Drive-Datei-ID');
  const r = await gapi.gapiJSON('GET', `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size,md5Checksum,modifiedTime&supportsAllDrives=true`);
  if (r.status !== 200) throw new Error(`Drive-Datei nicht gefunden (${r.status})`);
  return { ...r.data, google: String(r.data.mimeType).startsWith('application/vnd.google-apps.') };
}
const media = (fileId) => `/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`;

/** → { filename, mimeType, content (Buffer) } ; known = meta(fileId), if the caller has it */
async function driveFile(fileId, filename, { max = MAX_BYTES, known = null } = {}) {
  const m = known || await meta(fileId);
  const content = await bytes(m.google ? `/drive/v3/files/${fileId}/export?mimeType=application/pdf` : media(fileId), max);
  const name = filename || m.name;
  return { filename: m.google && !/\.pdf$/i.test(name) ? `${name}.pdf` : name, mimeType: m.google ? 'application/pdf' : m.mimeType, content };
}

/** length bytes from offset of a stored file of known size (not for Google Docs) */
async function driveRange(fileId, m, offset, length) {
  const size = Number(m.size);
  if (size > MAX_LARGE) throw tooLarge(MAX_LARGE);
  if (!(offset >= 0 && offset < size)) throw new Error('offset liegt außerhalb der Datei');
  return bytes(media(fileId), length, `bytes=${offset}-${Math.min(offset + length, size) - 1}`);
}

module.exports = { meta, driveFile, driveRange, MAX_BYTES, MAX_LARGE };
