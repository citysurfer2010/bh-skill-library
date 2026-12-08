'use strict';
/** A Drive file as bytes: Google Docs, Sheets and Slides as PDF, everything else as stored. */
const https = require('https');
const { getAccessToken } = require('./auth.js');
const gapi = require('./gapi.js');

const MAX_BYTES = 20 * 1024 * 1024;

async function bytes(path) {
  const token = await getAccessToken();
  return new Promise((resolve, reject) => {
    https.request({ hostname: 'www.googleapis.com', path, headers: { Authorization: `Bearer ${token}` } }, (res) => {
      const parts = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > MAX_BYTES) { res.destroy(); reject(new Error('Die Datei ist größer als 20 MB')); } else parts.push(c); });
      res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(parts)) : reject(new Error(`Drive antwortet ${res.statusCode}`))));
    }).on('error', reject).end();
  });
}

/** → { filename, mimeType, content (Buffer) } */
async function driveFile(fileId, filename) {
  if (!/^[\w-]{10,}$/.test(String(fileId))) throw new Error('Ungültige Drive-Datei-ID');
  const meta = await gapi.gapiJSON('GET', `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size&supportsAllDrives=true`);
  if (meta.status !== 200) throw new Error(`Drive-Datei nicht gefunden (${meta.status})`);
  const google = String(meta.data.mimeType).startsWith('application/vnd.google-apps.');
  const content = await bytes(google ? `/drive/v3/files/${fileId}/export?mimeType=application/pdf` : `/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`);
  const name = filename || meta.data.name;
  return { filename: google && !/\.pdf$/i.test(name) ? `${name}.pdf` : name, mimeType: google ? 'application/pdf' : meta.data.mimeType, content };
}

module.exports = { driveFile, MAX_BYTES };
