'use strict';
/** For browser.test.js: the app behind a /dispatch prefix with the fake services of fixture.js, and a browser. null without Playwright. */
const http = require('node:http');
const { fx, setup, teardown } = require('./fixture');

const HEAD = { 'x-user-email': 'admin@beispiel.de', 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };

async function start() {
  let browser;
  try { browser = await require('playwright').chromium.launch(); } catch { return null; }
  await setup();
  const port = Number(new URL(fx.t.base).port);
  const proxy = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url.replace(/^\/dispatch/, '') || '/', headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${proxy.address().port}/dispatch`;
  const errors = [];
  async function page(width = 1440, height = 900, touch = width < 900) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, extraHTTPHeaders: HEAD, locale: 'de-DE' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // /avatar/me belongs to the platform in front of the app
    p.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
    p.go = (to) => p.goto(base + to, { waitUntil: 'networkidle' });
    return p;
  }
  const close = async () => { await browser.close(); proxy.closeAllConnections(); proxy.close(); await teardown(); };
  return { page, close, errors, fx };
}

module.exports = { start };
