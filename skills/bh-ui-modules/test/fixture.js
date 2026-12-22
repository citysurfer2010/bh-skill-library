'use strict';
/**
 * Test page for the modules behind a path prefix (/x), invented PDFs and pictures, and a browser. null without Playwright.
 * SHOW_TOKENS points to the design tokens the page uses (default: the app template).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const SKILL = path.join(__dirname, '..');
const TOKENS = path.join(SKILL, '..', 'bh-webapp-skeleton', 'templates', 'new-web-app', 'app', 'public', 'css', 'tokens.css');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.html': 'text/html; charset=utf-8' };

async function pdf(pages, { rotate = 0, text = true } = {}) {
  const { PDFDocument, StandardFonts, degrees } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n += 1) {
    const page = doc.addPage([595, 842]);
    if (rotate) page.setRotation(degrees(rotate));
    if (!text) { page.drawRectangle({ x: 100, y: 500, width: 200, height: 100 }); continue; }
    page.drawText(`Abrechnung Musterstraße 3a, Seite ${n}`, { x: 60, y: 780, size: 20, font });
    page.drawText('Erika Mustermann, erika@beispiel.de', { x: 60, y: 740, size: 14, font });
    for (let i = 0; i < 20; i += 1) page.drawText(`Position ${i + 1}: Hausmeister und Gartenpflege, anteilig ${i + 1},00 Euro`, { x: 60, y: 690 - i * 26, size: 12, font });
    if (n === 1) page.drawText('Einmalwort Kaminkehrer', { x: 60, y: 120, size: 14, font });
  }
  return Buffer.from(await doc.save());
}

const PAGE = (parts) => `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/x/tokens.css"><link rel="stylesheet" href="/x/m/bh-document-viewer.css"><link rel="stylesheet" href="/x/page.css"></head>
<body><main id="bhs-main"><div id="host"></div></main><script src="/x/env.js"></script>${parts.map((p) => `<script src="/x/m/${p}"></script>`).join('')}</body></html>`;

async function start() {
  let chromium; let browser;
  try { ({ chromium } = require('playwright')); require('pdf-lib'); browser = await chromium.launch(); } catch { return null; }
  const { modules } = JSON.parse(fs.readFileSync(path.join(SKILL, 'manifest.json'), 'utf8'));
  const scripts = [...modules['bh-document-viewer'].js, ...modules['bh-side-drawer'].js, ...modules['bh-side-column'].js];
  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const files = {
    'one.pdf': await pdf(1), 'long.pdf': await pdf(60), 'turned.pdf': await pdf(1, { rotate: 90 }), 'plain.pdf': await pdf(2, { text: false }),
    'broken.pdf': Buffer.from('%PDF-1.7\nkaputt'), 'other.bin': Buffer.from('PK nichts'),
  };
  const maker = await browser.newPage({ viewport: { width: 900, height: 600 } });
  await maker.setContent('<body style="margin:0;background:linear-gradient(135deg,#dbeafe,#ffedd5);font:40px sans-serif"><p style="padding:40px">Foto Zählerstand, Musterstraße 3a</p></body>');
  files['photo.png'] = await maker.screenshot({ type: 'png' });
  files['photo.jpg'] = await maker.screenshot({ type: 'jpeg', quality: 80 });
  await maker.close();
  const log = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0].replace(/^\/x/, '');
    log.push(url);
    const send = (body, ext, code = 200) => { res.writeHead(code, { 'content-type': TYPES[ext] || 'application/octet-stream' }); res.end(body); };
    const file = (root, rel) => { const f = path.join(root, path.normalize(rel)); if (f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile()) send(fs.readFileSync(f), path.extname(f)); else send('', '', 404); };
    if (url === '/page.html') return send(PAGE(scripts), '.html');
    if (url === '/env.js') return send("window.APP_BASE = '/x';", '.js');
    if (url === '/tokens.css') return send(fs.readFileSync(process.env.SHOW_TOKENS || TOKENS), '.css');
    if (url === '/page.css') return send('body{margin:0;background:var(--bh-bg);font-family:var(--bh-font);--bh-sd-top:0px}#host{height:720px;max-height:100vh}', '.css');
    if (url.startsWith('/m/')) return file(path.join(SKILL, 'modules'), url.slice(3));
    if (url.startsWith('/vendor/pdfjs/')) return file(pdfjs, url.slice('/vendor/pdfjs/'.length));
    if (url === '/doc/big.pdf') return send(JSON.stringify({ error: 'Die Datei ist für die Vorschau zu groß (über 35 MB). Bitte in Drive öffnen.' }), '', 413);
    const doc = files[url.slice('/doc/'.length)];
    return doc ? send(doc, path.extname(url)) : send('', '', 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/x`;
  const errors = [];

  async function page({ width = 1000, height = 800, touch = false, dpr = 1, scheme = 'light' } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr, colorScheme: scheme, locale: 'de-DE', acceptDownloads: true });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${base}/page.html`, { waitUntil: 'load' });
    return p;
  }
  /** Mounts a viewer for the given fixture names and waits until the first one is shown or failed */
  async function open(p, names, options = {}) {
    await p.evaluate(async ([list, o]) => {
      window.viewer?.destroy();
      window.seen = { ready: [], errors: [] };
      window.viewer = BHDocumentViewer.mount(document.querySelector('.bh-sd-body #host') || document.getElementById('host'), { ...o, documents: list.map((n) => ({ title: n, url: `/x/doc/${n}` })), onReady: (r) => window.seen.ready.push({ index: r.index, pages: r.pages }), onError: (m) => window.seen.errors.push(m) });
      await window.viewer.ready;
    }, [names, options]);
  }
  const close = async () => { await browser.close(); server.closeAllConnections(); server.close(); };
  return { base, page, open, close, log, errors, files };
}

module.exports = { start };
