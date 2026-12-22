/**
 * Generic Google REST API Client.
 * All tools call `gapiJSON()` — the JSON response is parsed automatically.
 * For binary bodies (PDF export, file download) use `gapi()` directly.
 */
'use strict';

const https = require('https');
const { getAccessToken } = require('./auth.js');

/** What goes on the wire: strings and bytes as they are, everything else as JSON. */
function payload(body) {
  if (!body) return { data: null, json: false };
  const asIs = typeof body === 'string' || Buffer.isBuffer(body);
  return { data: asIs ? body : JSON.stringify(body), json: !asIs };
}

async function gapi(method, url, body, extraHeaders) {
  const token = await getAccessToken();
  const u     = new URL(url);
  const { data: bodyStr, json } = payload(body);
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
    ...extraHeaders,
  };
  return new Promise((resolve, reject) => {
    const req = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method, headers },
      (res) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(d).toString('utf8') })); }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function gapiJSON(method, url, body, extraHeaders) {
  const r = await gapi(method, url, body, extraHeaders);
  let parsed;
  try { parsed = JSON.parse(r.body); } catch { parsed = { _raw: r.body }; }
  return { status: r.status, data: parsed };
}

function ok(text)  { return { content: [{ type: 'text', text: String(text) }] }; }
function err(text) { return { content: [{ type: 'text', text: String(text) }], isError: true }; }
function apiErr(op, status, data) {
  const msg = data?.error?.message || data?.error || JSON.stringify(data).substring(0, 200);
  return err(`${op} Fehler ${status}: ${msg}`);
}
// Structured JSON return for programmatic consumers (Python-Skills via stdio).
// Text tools wrap their data in JSON.stringify, so the caller gets a typed
// object via JSON.parse(content[0].text) instead of having to regex-
// parse it. Enabled by the optional tool argument format:'json'.
function okJson(data) { return { content: [{ type: 'text', text: JSON.stringify(data) }] }; }

module.exports = { payload, gapi, gapiJSON, ok, err, apiErr, okJson };
