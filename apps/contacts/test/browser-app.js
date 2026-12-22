'use strict';
/** For browser.test.js: the app behind its /contacts prefix and a browser. null without Playwright. */
const http = require('node:http');
const { tmpDir } = require('./helpers');

const HEAD = { 'x-user-email': 'erika@beispiel.de', 'x-user-role': 'admin' };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

async function start() {
  let chromium; let browser;
  try { ({ chromium } = require('playwright')); browser = await chromium.launch(); } catch { return null; }
  process.env.DATA_DIR = tmpDir();
  process.env.TRUST_PROXY_AUTH = '1';
  const appServer = http.createServer(require('../server'));
  const port = await listen(appServer);
  const proxy = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url.replace(/^\/contacts/, '') || '/', headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  const base = `http://127.0.0.1:${await listen(proxy)}`;
  const api = async (method, url, body) => (await fetch(`${base}/contacts/api${url}`, { method, headers: { ...HEAD, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  /** A page with the panel of the contact open. */
  async function open(number, width = 1280, height = 800) {
    const touch = width < 900;
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, extraHTTPHeaders: HEAD, locale: 'de-DE' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`${base}/contacts/c/${number}`, { waitUntil: 'networkidle' });
    await page.locator('#ct-addresses [data-act=new]').waitFor();
    return page;
  }
  const close = async () => { await browser.close(); for (const s of [appServer, proxy]) { s.closeAllConnections(); s.close(); } };
  return { api, open, close };
}

module.exports = { start };
