'use strict';
/** Stand-in for the other apps (finance, contacts, dms, dispatch): records calls, answers from handlers. Invented data only. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

async function startStubs(handle) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const call = { method: req.method, path: url.pathname.replace('/api/external', ''), query: Object.fromEntries(url.searchParams), body: raw ? JSON.parse(raw) : null, email: req.headers['x-act-as-email'] };
      calls.push(call);
      const out = handle(call) || { status: 404, error: 'unbekannt' };
      const type = out.svg ? 'image/svg+xml' : 'application/json';
      res.writeHead(typeof out.status === 'number' ? out.status : 200, { 'content-type': type });
      res.end(out.svg || JSON.stringify(out));
    });
  });
  const base = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const secret = path.join(process.env.DATA_DIR, 'act-as');
  fs.writeFileSync(secret, 's'.repeat(48));
  Object.assign(process.env, { BH_ACT_AS_FILE: secret, BH_FINANCE_URL: base, BH_CONTACTS_URL: base, BH_DMS_URL: base, BH_DISPATCH_URL: base });
  return { base, calls, secret: 's'.repeat(48), close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

module.exports = { startStubs };
