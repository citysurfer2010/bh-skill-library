/** Access to the Synology through its web API, per user with their own account. */
'use strict';

const crypto = require('crypto');
const fs    = require('fs');
const https = require('https');
const os    = require('os');
const path  = require('path');

const RELOGIN = new Set([105, 106, 107, 119]);
const MESSAGES = { 400: 'Ungueltiger Pfad', 402: 'Keine Berechtigung', 407: 'Keine Berechtigung', 408: 'Datei oder Ordner nicht gefunden', 105: 'Keine Berechtigung' };
const JSON_LIMIT = 8 * 1024 * 1024;

const credsFile = () => path.join(process.env.HOME || os.homedir(), '.config', 'bh-nas', '.env');

function credentials() {
  let text;
  try { text = fs.readFileSync(credsFile(), 'utf8'); } catch { throw new Error('Synology noch nicht verbunden: im eigenen Terminal bh-nas-connect ausfuehren (Skill bh-nas).'); }
  const get = (k) => (text.split('\n').find((l) => l.startsWith(`${k}=`)) || '').slice(k.length + 1);
  return { user: get('BH_NAS_USER'), password: get('BH_NAS_PASSWORD') };
}

// The Synology has its own certificate: it is pinned and compared exactly.
function tlsOptions() {
  const fingerprint = process.env.BH_NAS_FP;
  return {
    ca: Buffer.from(process.env.BH_NAS_CA_B64 || '', 'base64').toString('utf8'),
    // The Synology does not send its CA: trust the pinned certificate itself, the fingerprint check still applies.
    allowPartialTrustChain: true,
    checkServerIdentity: (_host, cert) => (cert.fingerprint256 === fingerprint ? undefined : new Error('Zertifikat der Synology stimmt nicht')),
  };
}

function realPost(params, { limit = JSON_LIMIT } = {}) {
  const url = new URL('/webapi/entry.cgi', process.env.BH_NAS_URL);
  const body = new URLSearchParams(params).toString();
  return new Promise((resolve, reject) => {
    const req = https.request(url, { ...tlsOptions(), method: 'POST', timeout: 45_000, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } }, (res) => {
      const parts = []; let size = 0; let truncated = false;
      res.on('data', (c) => {
        size += c.length; parts.push(c);
        if (size > limit) { truncated = true; res.destroy(); resolve({ type: res.headers['content-type'] || '', body: Buffer.concat(parts), truncated }); }
      });
      res.on('end', () => { if (!truncated) resolve({ type: res.headers['content-type'] || '', body: Buffer.concat(parts), truncated }); });
      res.on('error', (e) => { if (!truncated) reject(e); });
    });
    req.on('timeout', () => req.destroy(new Error('Synology antwortet nicht')));
    req.on('error', reject);
    req.end(body);
  });
}

let transport = realPost;
let sid = null;
const setTransport = (t) => { transport = t; sid = null; };

/** Sends one file. Large files are streamed from disk, so a video never has to fit into memory. */
function realUpload(query, fields, file) {
  const url = new URL(`/webapi/entry.cgi?${new URLSearchParams(query)}`, process.env.BH_NAS_URL);
  const boundary = `----bh${crypto.randomBytes(12).toString('hex')}`;
  const fieldsPart = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('');
  const safeName = file.name.replace(/["\r\n]/g, '_');
  const head = Buffer.from(`${fieldsPart}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const size = file.data ? file.data.length : file.size;
  return new Promise((resolve, reject) => {
    const req = https.request(url, { ...tlsOptions(), method: 'POST', timeout: 1_800_000, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': head.length + size + tail.length } }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { reject(e); } }); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Synology antwortet nicht')));
    req.on('error', reject);
    req.write(head);
    if (file.data) { req.end(Buffer.concat([file.data, tail])); return; }
    const stream = fs.createReadStream(file.path);
    stream.on('error', (e) => req.destroy(e));
    stream.on('end', () => req.end(tail));
    stream.pipe(req, { end: false });
  });
}
let uploadTransport = realUpload;
const setUploadTransport = (t) => { uploadTransport = t || realUpload; };

function fail(code) { return Object.assign(new Error(MESSAGES[code] || `Synology-Fehler ${code}`), { code }); }
const parse = (r) => JSON.parse(r.body.toString('utf8'));

async function login() {
  const { user, password } = credentials();
  const r = parse(await transport({ api: 'SYNO.API.Auth', version: '6', method: 'login', account: user, passwd: password, session: 'FileStation', format: 'sid' }));
  if (!r.success) throw new Error('Anmeldung an der Synology fehlgeschlagen: bitte bh-nas-connect erneut ausfuehren.');
  sid = r.data.sid;
}

/** Runs a call and logs in again once if the session has expired. */
async function request(params, options) {
  if (!sid) await login();
  let res = await transport({ ...params, _sid: sid }, options);
  if (res.type.includes('json')) {
    const code = parse(res).error?.code;
    if (RELOGIN.has(code)) { await login(); res = await transport({ ...params, _sid: sid }, options); }
  }
  return res;
}

async function call(api, version, method, params = {}) {
  const r = parse(await request({ api, version: String(version), method, ...params }));
  if (!r.success) throw fail(r.error?.code);
  return r.data;
}

/** Reads at most maxBytes of a file, or with thumb the Synology's own preview of a picture (true: long side about 1280, or a size name). */
async function download(file, maxBytes, { thumb = false } = {}) {
  const params = thumb ? { api: 'SYNO.FileStation.Thumb', version: '2', method: 'get', path: file, size: thumb === true ? 'large' : thumb }
    : { api: 'SYNO.FileStation.Download', version: '2', method: 'download', path: JSON.stringify([file]), mode: 'download' };
  const res = await request(params, { limit: maxBytes });
  if (res.type.includes('application/json')) { const r = parse(res); if (r.success === false) throw fail(r.error?.code); }
  return res;
}

/** GET download as a stream, optionally one byte range. Resolves with the response once the headers are there. */
function realOpen(params, { range, signal } = {}) {
  const url = new URL(`/webapi/entry.cgi?${new URLSearchParams(params)}`, process.env.BH_NAS_URL);
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ...tlsOptions(), timeout: 60_000, signal, headers: range ? { range: `bytes=${range[0]}-${range[1]}` } : {} }, resolve);
    req.on('timeout', () => req.destroy(new Error('Synology antwortet nicht')));
    req.on('error', reject);
  });
}
let opener = realOpen;
const setOpener = (fn) => { opener = fn || realOpen; };

/**
 * Opens a file for reading. With range [first, last] the answer says whether the Synology honoured it (206):
 * if not, `ranged` is false and the stream carries the whole file.
 */
async function openFile(file, options = {}) {
  if (!sid) await login();
  const send = () => opener({ api: 'SYNO.FileStation.Download', version: '2', method: 'download', path: JSON.stringify([file]), mode: 'download', _sid: sid }, options);
  let res = await send();
  if (String(res.headers['content-type'] || '').includes('json')) {
    const parts = []; for await (const c of res) parts.push(c);
    const code = parse({ body: Buffer.concat(parts) }).error?.code;
    if (!RELOGIN.has(code)) throw fail(code);
    await login(); res = await send();
    if (String(res.headers['content-type'] || '').includes('json')) { res.destroy(); throw fail(code); }
  }
  if (res.statusCode !== 200 && res.statusCode !== 206) { res.destroy(); throw new Error(`Synology antwortet mit ${res.statusCode}`); }
  const total = Number(/\/(\d+)$/.exec(res.headers['content-range'] || '')?.[1]) || null;
  return { stream: res, ranged: res.statusCode === 206, total };
}

/** Reads `length` bytes at `start`. Null if the Synology cannot do ranges and the piece is not the beginning. */
async function readRange(file, start, length, options = {}) {
  const { stream, ranged } = await openFile(file, { ...options, range: [start, start + length - 1] });
  if (!ranged && start > 0) { stream.destroy(); return null; }
  const parts = []; let size = 0;
  for await (const c of stream) { parts.push(c); size += c.length; if (size >= length) break; }
  stream.destroy();
  return Buffer.concat(parts).subarray(0, length);
}

/** A promise with a limit: whatever hangs behind it, the caller goes on. */
function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Synology antwortet nicht')), ms); })]).finally(() => clearTimeout(timer));
}
/** Is the Synology there? Then a file that hangs is the file's own fault. */
const answers = () => within(call('SYNO.FileStation.Info', 2, 'get'), 10_000).then(() => true, (e) => typeof e.code === 'number');

/** Writes one file; the caller decides the folder. Existing files stay untouched. */
async function upload(dir, name, source) {
  if (!sid) await login();
  const file = Buffer.isBuffer(source) ? { name, data: source } : { name, path: source.path, size: source.size };
  const send = () => uploadTransport({ api: 'SYNO.FileStation.Upload', version: '2', method: 'upload', _sid: sid }, { path: dir, create_parents: 'true', overwrite: 'false' }, file);
  let r = await send();
  if (!r.success && RELOGIN.has(r.error?.code)) { await login(); r = await send(); }
  return r;
}

function checkPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/') || p.split('/').includes('..') || /[\0\r\n]/.test(p)) throw new Error('Pfad muss absolut sein, zum Beispiel /Backup/ordner');
  return p;
}

const ok = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const TLS_CODES = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY']);
const failed = (e) => ({ content: [{ type: 'text', text: TLS_CODES.has(e.code) ? 'Das Zertifikat der Synology ist noch nicht eingerichtet (siehe LIMITATIONS.md im Skill bh-nas).' : e.message }], isError: true });
const guarded = (fn) => async (args) => { try { return ok(await fn(args || {})); } catch (e) { return failed(e); } };

module.exports = { upload, setUploadTransport, call, download, checkPath, guarded, setTransport, tlsOptions, openFile, readRange, setOpener, within, answers };
