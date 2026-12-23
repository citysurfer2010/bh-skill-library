'use strict';
/** For browser.test.js: the app behind a /cases prefix, stand-ins for the other apps, and a browser. null without Playwright. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('./helpers');

const HEAD = { 'x-user-email': 'erika@beispiel.de', 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const contacts = Array.from({ length: 80 }, (_, i) => ({ number: `C${String(i + 1).padStart(6, '0')}`, name: `Person ${String(i + 1).padStart(2, '0')}` }));

/** handle(method, path, body) may answer for another app; else an empty list (contacts: invented people). */
async function start(handle) {
  let chromium; let browser;
  try { ({ chromium } = require('playwright')); browser = await chromium.launch(); } catch { return null; }
  process.env.DATA_DIR = tmpDir();
  const otherApps = { down: false };
  const stub = http.createServer((req, res) => {
    if (otherApps.down) { res.writeHead(500); res.end(); return; }
    const url = new URL(req.url, 'http://x'); const q = (url.searchParams.get('q') || '').toLowerCase();
    const items = url.pathname.endsWith('/contacts') ? contacts.filter((c) => c.name.toLowerCase().includes(q)) : [];
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const out = handle?.(req.method, url.pathname.replace('/api/external', ''), raw ? JSON.parse(raw) : null) || { items };
      res.writeHead(200, { 'content-type': out.svg ? 'image/svg+xml' : 'application/json' }); res.end(out.svg || JSON.stringify(out));
    });
  });
  const other = `http://127.0.0.1:${await listen(stub)}`;
  Object.assign(process.env, { TRUST_PROXY_AUTH: '1', BH_FINANCE_URL: other, BH_CONTACTS_URL: other, BH_DMS_URL: other, BH_DISPATCH_URL: other, BH_ACT_AS_FILE: path.join(process.env.DATA_DIR, 'act') });
  fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'x'.repeat(48));
  const appServer = http.createServer(require('../server'));
  const port = await listen(appServer);
  const proxy = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url.replace(/^\/cases/, '') || '/', headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  const base = `http://127.0.0.1:${await listen(proxy)}/cases`;
  const api = async (method, url, body) => (await fetch(base + url, { method, headers: { ...HEAD, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const errors = [];
  async function page(width = 1440, height = 900, touch = width < 900) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, extraHTTPHeaders: HEAD, locale: 'de-DE' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.go = (to) => p.goto(base + to, { waitUntil: 'networkidle' });
    return p;
  }
  const close = async () => { await browser.close(); for (const s of [appServer, proxy, stub]) { s.closeAllConnections(); s.close(); } };
  return { api, page, close, errors, otherApps };
}

module.exports = { start };
