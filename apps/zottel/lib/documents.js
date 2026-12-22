'use strict';
/** A Google Doc, sheet, PDF or photo as bytes for the viewer, in parts through the gateway. Held in memory for a few minutes, never on disk. */
const gateway = require('./gateway');

const PART = 6 * 1024 * 1024;
const MAX = 35 * 1024 * 1024;
const KEEP_MS = 3 * 60_000; const KEEP = 4;
const TYPES = { '%PDF': 'application/pdf', '\x89PNG': 'image/png', '\xff\xd8\xff': 'image/jpeg' };
const fail = (message, status) => Object.assign(new Error(message), { status });
const cache = new Map(); // "email\nfile" → { at, promise }

async function fetchFile(email, fileId) {
  const parts = []; let got = 0; let r; let md5 = null;
  do {
    r = JSON.parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId, images: true, offset: got, length: PART }));
    const part = Buffer.from(r.base64, 'base64');
    if (!part.length || (md5 && r.md5 !== md5)) throw new Error('Datei nicht vollständig geladen');
    if (r.size > MAX) throw fail('Das Dokument ist für die Vorschau zu groß. Bitte in Google öffnen.', 413);
    md5 = r.md5 || null; parts.push(part); got += part.length;
  } while (r.offset !== undefined && got < r.size);
  const bytes = Buffer.concat(parts); const start = bytes.subarray(0, 4).toString('latin1');
  const type = Object.entries(TYPES).find(([mark]) => start.startsWith(mark))?.[1];
  if (!type) throw fail('Diese Dateiart kann hier nicht angezeigt werden. Bitte in Google öffnen.', 415);
  return { bytes, type };
}

/** → { bytes, type } */
function load(email, fileId) {
  const key = `${email}\n${fileId}`; const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const promise = fetchFile(email, fileId);
  cache.delete(key); cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  while (cache.size > KEEP) cache.delete(cache.keys().next().value);
  setTimeout(() => { if (cache.get(key)?.promise === promise) cache.delete(key); }, KEEP_MS).unref();
  return promise;
}

function send(res, title, { bytes, type }) {
  res.set({ 'Content-Type': type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(title)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.end(bytes);
}

module.exports = { load, send };
