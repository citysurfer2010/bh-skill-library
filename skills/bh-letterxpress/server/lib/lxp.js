'use strict';
/**
 * LetterXpress API v3 (https://api.letterxpress.de/v3). Every request carries auth in a JSON body, also GET.
 * Account and key only from the environment (BH_LETTERXPRESS_USER / _KEY), never in the repo.
 */
const https = require('https');
const crypto = require('crypto');

const HOST = 'api.letterxpress.de';
const TIMEOUT_MS = 60_000;
const hasKey = () => !!(process.env.BH_LETTERXPRESS_USER && process.env.BH_LETTERXPRESS_KEY);
const auth = (mode) => ({ username: process.env.BH_LETTERXPRESS_USER, apikey: process.env.BH_LETTERXPRESS_KEY, mode });

let transport = (method, path, body) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = https.request({ host: HOST, path: `/v3/${path}`, method, headers: { 'content-type': 'application/json', accept: 'application/json', 'content-length': Buffer.byteLength(data) }, timeout: TIMEOUT_MS }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text }); });
  });
  req.on('timeout', () => req.destroy(new Error('LetterXpress antwortet nicht')));
  req.on('error', reject);
  req.end(data);
});
const setTransport = (fn) => { transport = fn; };

/** → data of the answer. Errors name the status and LetterXpress' message, never the key. */
async function call(method, path, extra = {}, mode = 'live') {
  const r = await transport(method, path, { auth: auth(mode), ...extra });
  if (r.status >= 200 && r.status < 300 && r.json && (r.json.status === undefined || r.json.status < 300)) return r.json.data ?? r.json;
  const msg = r.json?.message || r.json?.error || String(r.text || '').slice(0, 200);
  const detail = r.json?.errors ? ` (${JSON.stringify(r.json.errors).slice(0, 300)})` : '';
  throw new Error(`LetterXpress ${r.status}: ${msg}${detail}`);
}

const checksum = (base64) => crypto.createHash('md5').update(base64).digest('hex');
const ok = (text) => ({ content: [{ type: 'text', text: String(text) }] });
const err = (text) => ({ content: [{ type: 'text', text: String(text) }], isError: true });
const json = (data) => ok(JSON.stringify(data));

/** The printing options a person can choose; everything else stays at its safe default. */
function specification({ color = false, duplex = false, international = false } = {}) {
  return { color: color ? '4' : '1', mode: duplex ? 'duplex' : 'simplex', shipping: international ? 'international' : 'national' };
}
const REGISTERED = { none: null, einwurf: 'r1', einschreiben: 'r2' };
function registered(value, international) {
  if (value === undefined || value === null || value === '' || value === 'none') return null;
  const code = REGISTERED[value] || (['r1', 'r2'].includes(value) ? value : undefined);
  if (code === undefined) throw new Error('registered muss none, einwurf oder einschreiben sein');
  if (code && international) throw new Error('Einschreiben geht nur innerhalb Deutschlands');
  return code;
}

/** Base64 of a PDF, checked: it has to be a PDF and at most 50 MB. */
function pdfBase64(value) {
  const b64 = String(value || '').replace(/\s+/g, '');
  if (!b64) throw new Error('pdfBase64 fehlt');
  const head = Buffer.from(b64.slice(0, 12), 'base64').toString('latin1');
  if (!head.startsWith('%PDF-')) throw new Error('Das ist kein PDF');
  if (b64.length * 0.75 > 50 * 1024 * 1024) throw new Error('Das PDF ist größer als 50 MB');
  return b64;
}

/** A job as the person needs it. */
function job(d) {
  const items = Array.isArray(d?.items) ? d.items : [];
  return { id: d?.id, status: d?.status, created: d?.created_at, dispatchDate: d?.dispatch_date || null, registered: d?.registered || null, color: d?.color === '4' ? 'Farbe' : 'Schwarz-Weiß', mode: d?.mode, notice: d?.notice || null, filename: d?.filename_original || null,
    letters: items.map((i) => ({ address: i.address, pages: i.pages, price: Math.round(((Number(i.amount) || 0) + (Number(i.vat) || 0)) * 100) / 100, status: i.status, tracking: i.tracking_code || null, trackingStatus: i.tracking_status && i.tracking_status !== '--' ? i.tracking_status : null })) };
}

module.exports = { call, hasKey, setTransport, checksum, ok, err, json, specification, registered, pdfBase64, job };
