'use strict';
/** The document viewer in the DMS panel, in a real browser behind the /dms prefix (fake Drive, data made up). Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');

const HEAD = { 'x-user-email': 'admin@beispiel.de', 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };
const errors = [];
let browser; let proxy; let base; let letter; let office;

async function pdf(pages) {
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n += 1) doc.addPage([595, 842]).drawText(`Abrechnung Musterstraße 3a, Seite ${n}`, { x: 60, y: 780, size: 20, font });
  return Buffer.from(await doc.save());
}

before(async () => {
  try { browser = await require('playwright').chromium.launch(); } catch { return; }
  await fx.setup();
  const port = Number(new URL(fx.t.base).port);
  proxy = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url.replace(/^\/dms/, '') || '/', headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${proxy.address().port}/dms`;
  const stamp = `${process.pid}-${Date.now()}`;
  fx.drive[`v-${stamp}`] = { name: 'Abrechnung.pdf', pdf: await pdf(4) };
  letter = documents.create({ drive_id: `v-${stamp}`, drive_url: 'https://drive.google.com/file/d/v/view', file_name: 'Abrechnung.pdf', mime: 'application/pdf', title: 'Abrechnung 2025', status: 'review', problem: 'Bitte prüfen' }, HEAD['x-user-email']);
  office = documents.create({ drive_id: `o-${stamp}`, file_name: 'Brief.docx', title: 'Brief', status: 'review', problem: 'Bitte prüfen' }, HEAD['x-user-email']);
});
after(async () => { if (!browser) return; await browser.close(); proxy.closeAllConnections(); proxy.close(); await fx.teardown(); });

async function open(number, size = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport: size, extraHTTPHeaders: HEAD, locale: 'de-DE' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://drive.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>Drive</p>' }));
  await page.goto(`${base}/d/${number}`, { waitUntil: 'load' });
  return page;
}
const run = (name, fn) => test(name, async (t) => (browser ? fn() : t.skip('kein Playwright')));

run('PDF in the panel: drawn by the viewer, no Drive frame, the Drive link stays', async () => {
  const page = await open(letter.number);
  await page.locator('.bh-sd-body .bhdv-page canvas').first().waitFor();
  assert.equal(await page.locator('.bhdv-total').textContent(), 'von 4');
  assert.equal(await page.locator('.bh-sd-body iframe').count(), 0);
  assert.equal(await page.locator('.bh-sd-body a', { hasText: 'In Drive öffnen' }).count(), 1);
  assert.ok(await page.locator('.bhdv-num').evaluate((e) => e.offsetWidth) < 60, 'the form styles of the app do not stretch the page field');
  assert.equal(await page.locator('.bhdv-bar button').evaluateAll((all) => new Set(all.map((b) => Math.round(b.getBoundingClientRect().top))).size), 1, 'one row in the panel');
  assert.equal(page.workers().length, 1, 'pdf.js worker from the app');
  assert.deepEqual(errors, []);
  await page.context().close();
});

run('saving a field redraws the panel and keeps file, page and zoom; closing frees the worker', async () => {
  const page = await open(letter.number);
  let fetched = 0;
  page.on('request', (r) => { if (r.url().endsWith('/content')) fetched += 1; });
  await page.locator('.bhdv-page canvas').first().waitFor();
  fetched = 0; // the first load may start after the load event
  await page.fill('.bhdv-num', '3'); await page.press('.bhdv-num', 'Enter');
  await page.locator('.bhdv-page[data-page="3"] canvas').waitFor();
  await page.evaluate(() => { document.querySelector('.bhdv').dataset.same = '1'; });
  await page.fill('#dm-invoice_no', 'R-2025'); await page.press('#dm-invoice_no', 'Tab');
  await page.locator('.bh-toast, .toast').first().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.bhdv[data-same="1"]').count(), 1);
  assert.equal(await page.inputValue('.bhdv-num'), '3');
  assert.equal(fetched, 0, 'not fetched again');
  await page.click('.bh-sd-close');
  for (let i = 0; i < 40 && page.workers().length; i += 1) await page.waitForTimeout(100);
  assert.equal(page.workers().length, 0);
  assert.deepEqual(errors, []);
  await page.context().close();
});

run('wider panel, larger page; phone fills the screen without sideways scrolling', async () => {
  const page = await open(letter.number);
  await page.locator('.bhdv-page canvas').first().waitFor();
  const narrow = await page.locator('.bhdv-page').first().evaluate((e) => e.offsetWidth);
  await page.focus('.bh-sd-grip'); await page.keyboard.press('Home');
  await page.waitForFunction((w) => document.querySelector('.bhdv-page').offsetWidth > w + 300, narrow);
  await page.context().close();
  const phone = await open(letter.number, { width: 390, height: 780 });
  await phone.locator('.bhdv-page canvas').first().waitFor();
  assert.equal(await phone.evaluate(() => [...document.querySelectorAll('.bh-sd-body, .bhdv-scroll')].every((e) => e.scrollWidth <= e.clientWidth + 1)), true);
  assert.equal(await phone.locator('.bh-sd-grip').isVisible(), false);
  assert.deepEqual(errors, []);
  await phone.context().close();
});

run('other file kinds stay in the Drive frame', async () => {
  const page = await open(office.number);
  await page.locator('.bh-sd-body iframe.dm-preview').waitFor();
  assert.equal(await page.locator('.bhdv').count(), 0);
  assert.deepEqual(errors, []);
  await page.context().close();
});
