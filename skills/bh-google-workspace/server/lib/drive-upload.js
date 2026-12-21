'use strict';
/**
 * A large file into Drive in parts (resumable upload of the Drive API, 21.12.2026): the gateway takes at most 16 MB per request.
 * start gives the session URL of Google, part sends one piece to it; after a broken piece Google is asked how much it has.
 */
const https = require('https');
const { getAccessToken } = require('./auth.js');

const UNIT = 256 * 1024;
const MAX_PART = 24 * UNIT; // 6 MB
const MAX_TOTAL = 100 * 1024 * 1024;
const FIELDS = 'id,name,mimeType,webViewLink,size,parents';

/** One request to www.googleapis.com → { status, headers, body }; tests hand in a fake */
const http = {
  send: (url, { method, headers, body }) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers, timeout: 60_000 }, (res) => {
      const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(d).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('Zeitueberschreitung')));
    req.on('error', reject);
    req.end(body);
  }),
};

/** Only an upload session of Drive gets the person's token */
function checkSession(session) {
  let u; try { u = new URL(String(session)); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || u.hostname !== 'www.googleapis.com' || u.port || u.username || u.password || u.pathname !== '/upload/drive/v3/files' || !u.searchParams.get('upload_id')) throw new Error('Ungültige Upload-Sitzung');
  return u.href;
}

async function start({ fileName, parentId, mimeType, size }) {
  const total = Math.trunc(Number(size));
  if (!fileName || !parentId || !(total > 0) || total > MAX_TOTAL) throw new Error('fileName, parentId und size (bis 100 MB) angeben');
  const meta = Buffer.from(JSON.stringify({ name: fileName, parents: [parentId] }));
  const r = await http.send(`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`, { method: 'POST', body: meta, headers: {
    Authorization: `Bearer ${await getAccessToken()}`, 'Content-Type': 'application/json; charset=UTF-8', 'Content-Length': meta.length, 'X-Upload-Content-Type': mimeType || 'application/octet-stream', 'X-Upload-Content-Length': total } });
  if (r.status !== 200) throw new Error(`Upload-Fehler ${r.status}: ${r.body.slice(0, 200)}`);
  return { session: checkSession(r.headers.location) };
}

/** Google's answer: 200/201 = complete, 308 = it has the bytes named in „Range“ */
function answer(r, total) {
  if (r.status === 200 || r.status === 201) return JSON.parse(r.body);
  if (r.status !== 308) throw new Error(`Upload-Fehler ${r.status}: ${r.body.slice(0, 200)}`);
  const end = /-(\d+)$/.exec(r.headers.range || '');
  return { done: false, next: Math.min(end ? Number(end[1]) + 1 : 0, total) };
}

/** → { done: false, next } or the file { id, name, mimeType, webViewLink, … } */
async function part({ session, offset, total, base64 }) {
  const url = checkSession(session);
  const bytes = Buffer.from(String(base64 || ''), 'base64');
  const end = offset + bytes.length;
  if (!Number.isInteger(offset) || !Number.isInteger(total) || offset < 0 || !bytes.length || end > total || total > MAX_TOTAL) throw new Error('offset, total und base64 passen nicht zusammen');
  if (bytes.length > MAX_PART || (end < total && bytes.length % UNIT)) throw new Error('Stücke bis 6 MB, außer dem letzten Vielfache von 256 KiB');
  const put = async (body, range) => http.send(url, { method: 'PUT', body, headers: { Authorization: `Bearer ${await getAccessToken()}`, 'Content-Length': body.length, 'Content-Range': range } });
  let r;
  try { r = await put(bytes, `bytes ${offset}-${end - 1}/${total}`); } catch { r = null; }
  if (!r || r.status >= 500) r = await put(Buffer.alloc(0), `bytes */${total}`); // broken off: what has Google got?
  return answer(r, total);
}

module.exports = { start, part, checkSession, http, MAX_PART };
