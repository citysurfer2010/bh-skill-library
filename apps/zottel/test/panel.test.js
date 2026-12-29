'use strict';
/** In a real browser (Matti 22.12.2026): conversations on the left, plan, results and documents on the right. Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { PDFDocument } = require('pdf-lib');
const { startApp } = require('./helpers');
const store = require('../lib/store');
const gateway = require('../lib/gateway');

const ME = `panel-${Date.now().toString(36)}@beispiel.de`;
const FILE = 'dokument-eins-1234567890';
const LINK = `https://docs.google.com/document/d/${FILE}`;
let t; let proxy; let base; let browser; let one; let two; const asked = [];

before(async () => {
  t = await startApp();
  const doc = await PDFDocument.create();
  for (const text of ['Kuendigung Zeitung', 'Zweite Seite']) doc.addPage([595, 842]).drawText(text, { x: 60, y: 700, size: 20 });
  const bytes = Buffer.from(await doc.save());
  gateway.callTool = async (email, name, args) => { asked.push([email, name, args.fileId]); return JSON.stringify({ base64: bytes.toString('base64'), size: bytes.length, mimeType: 'application/pdf' }); };
  store.setTitle(store.createSetupChat(ME).id, 'Einrichtung');
  one = store.createChat(ME); store.setTitle(one.id, 'Schreiben an Vereine');
  two = store.createChat(ME); store.setTitle(two.id, 'Urlaub planen');
  store.setSteps(one.id, [{ text: 'Vertraege suchen', done: true }, { text: 'Schreiben anlegen', done: false }]);
  const others = ['Verein A', 'Verein B', 'Verein C', 'Verein D'].map((n, i) => `[${n}](https://docs.google.com/document/d/anderes-dokument-${i}/edit)`).join(', ');
  store.addMessage(one.id, { role: 'assistant', content: `Fertig: [Dokument öffnen](${LINK}/edit?usp=drivesdk), ${others}` });
  store.addMessage(one.id, { role: 'assistant', content: `Noch einmal: [Kündigung Zeitung](${LINK}/edit)` });
  const port = Number(new URL(t.base).port);
  proxy = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url.replace(/^\/zottel/, '') || '/', headers: { ...req.headers, 'x-user-email': ME, 'x-user-name': 'Erika Mustermann', 'x-user-role': 'user' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.on('error', () => up.destroy()); res.on('close', () => up.destroy()); up.on('error', () => res.destroy()); req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${proxy.address().port}/zottel`;
  try { browser = await require('playwright').chromium.launch(); } catch { browser = null; }
});
after(async () => { await browser?.close(); proxy.closeAllConnections(); proxy.close(); await t.close(); });
const run = (name, fn) => test(name, async (c) => (browser ? fn() : c.skip('kein Playwright')));
async function open(path, width = 1440, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'de-DE', hasTouch: width < 900, isMobile: width < 900 });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(base + path, { waitUntil: 'load' }); return page;
}
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const until = async (page, check) => { for (let i = 0; i < 60; i += 1) { if (await check()) return; await page.waitForTimeout(100); } assert.fail('Zustand nicht erreicht'); };

test('results: one entry per file under its best name; documents of other chats and other people stay closed', async () => {
  const found = require('../lib/side').results(one.id).filter((r) => r.file === FILE);
  assert.deepEqual(found.map((r) => r.title), ['Kündigung Zeitung']);
  const status = async (chat, file, as = ME) => (await t.call(`/api/chats/${chat}/documents/${file}/content`, { as })).status;
  assert.equal(await status(one.id, FILE), 200);
  assert.equal(await status(two.id, FILE), 404); assert.equal(await status(one.id, 'fremd'), 404); assert.equal(await status(one.id, FILE, 'x@beispiel.de'), 404);
  assert.deepEqual(asked[0], [ME, 'google_drive_pdfBytes', FILE]);
});

run('left: search, rename, pin and delete a conversation', async () => {
  const page = await open(`/c/${one.id}`); const row = (id) => page.locator(`.bhs-sidebar [data-chat-row="${id}"]`);
  await row(two.id).waitFor();
  await page.fill('.bhs-sidebar [data-chat-search]', 'urlaub'); assert.ok(await row(two.id).isVisible()); assert.ok(!(await row(one.id).isVisible()));
  await page.fill('.bhs-sidebar [data-chat-search]', ''); await page.locator('.zt-page textarea').first().focus();
  const act = async (id, name) => { await row(id).hover(); await row(id).locator('[data-chat-menu]').click(); await shot(page, 'menu'); await page.getByRole('menuitem', { name }).click(); };
  await act(two.id, 'Umbenennen'); await page.fill('.bhs-sidebar .zt-chat-name', 'Sommerurlaub'); await page.keyboard.press('Enter');
  await until(page, async () => store.chatOf(ME, two.id).title === 'Sommerurlaub' && (await row(two.id).textContent()).includes('Sommerurlaub'));
  store.addMessage(one.id, { role: 'user', content: 'neuer' });
  await act(two.id, 'Oben anpinnen');
  await until(page, async () => (await page.locator('.bhs-sidebar [data-chat-row]').first().getAttribute('data-chat-row')) === two.id);
  assert.equal(store.listChats(ME)[0].id, two.id);
  const gone = store.createChat(ME); store.setTitle(gone.id, 'Weg damit'); await page.reload(); await act(gone.id, 'Löschen');
  assert.ok(store.chatOf(ME, gone.id), 'the first click only asks'); await page.getByRole('menuitem', { name: 'Wirklich löschen?' }).click();
  await until(page, async () => !store.chatOf(ME, gone.id));
  assert.deepEqual(page.errors, []); await page.context().close();
});

run('right: plan can be ticked and removed, the column is dragged and keeps its width, results are searched', async () => {
  const page = await open(`/c/${one.id}`);
  await page.locator('[data-step="1"]').click(); await until(page, async () => store.stepsOf(one.id)[1].done);
  await page.getByText('Alle Schritte erledigt').waitFor();
  const side = page.locator('.zt-side'); const width = async () => Math.round((await side.boundingBox()).width);
  assert.equal(await width(), 300);
  const grip = await page.locator('.zt-with-side > .bh-sc-grip').boundingBox();
  await page.mouse.move(grip.x + 5, 400); await page.mouse.down(); await page.mouse.move(grip.x - 195, 400, { steps: 4 }); await page.mouse.up();
  assert.ok(Math.abs(await width() - 500) < 8, String(await width())); await shot(page, 'side');
  await page.fill('[data-result-search]', 'verein c'); assert.equal(await page.locator('[data-results] li').count(), 1);
  await page.reload(); await page.locator('[data-plan-clear]').click(); await until(page, async () => !store.stepsOf(one.id).length);
  assert.ok(Math.abs(await width() - 500) < 8); assert.deepEqual(page.errors, []); await page.context().close();
});

run('documents open beside the chat, can be read and searched, with an address of their own', async () => {
  const page = await open(`/c/${one.id}`);
  await page.locator(`[data-doc="${FILE}"]`).click(); await page.locator('.zt-doc-view canvas').first().waitFor();
  await until(page, async () => (await page.locator('.zt-doc-view').textContent()).includes('von 2'));
  assert.match(page.url(), new RegExp(`doc=${FILE}`)); await page.waitForTimeout(500); await shot(page, 'doc');
  assert.equal(await page.getByRole('link', { name: 'In Google öffnen' }).getAttribute('href'), `${LINK}/edit`);
  assert.ok(!(await page.locator('.zt-side').isVisible()), 'the chat keeps its room');
  await page.reload(); await page.locator('.zt-doc-view canvas').first().waitFor();
  await page.locator('.bh-sd-close').click(); assert.doesNotMatch(page.url(), /doc=/);
  await page.locator('.zt-log a', { hasText: 'Kündigung Zeitung' }).click(); await page.locator('.zt-doc-view canvas').first().waitFor();
  assert.deepEqual(page.errors, []); await page.context().close();
});

run('phone: menu with search and actions, documents fill the screen, nothing runs over the side', async () => {
  const page = await open(`/c/${one.id}`, 390, 844);
  await page.locator('.bhs-menu-btn').click(); const more = page.locator(`.bhs-drawer [data-chat-row="${one.id}"] [data-chat-menu]`);
  assert.ok((await more.boundingBox()).height >= 44); await more.click(); await page.getByRole('menuitem', { name: 'Umbenennen' }).waitFor(); await shot(page, 'phone-menu');
  await page.keyboard.press('Escape'); await page.locator('.bhs-drawer-close').click();
  await page.locator('[data-side-open]').click(); await page.waitForTimeout(300); await shot(page, 'phone-side'); await page.locator(`[data-doc="${FILE}"]`).click(); await page.locator('.zt-doc-view canvas').first().waitFor(); await page.waitForTimeout(400); await shot(page, 'phone-doc');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(page.errors, []); await page.context().close();
});

run('DocHub card: shows the preview of the server, nothing to edit, never „immer“, fits every width', async () => {
  const chat = store.createChat(ME); store.setTitle(chat.id, 'Vertrag unterschreiben');
  store.addMessage(chat.id, { role: 'user', content: 'Schick den Vertrag bitte zur Unterschrift.' });
  store.addCard(chat.id, { tool: 'dochub_send', toolCallId: 'c1', args: { document: 'd1', confirm: true, check: '0123456789abcdef',
    _preview: 'Anfrage senden: Mietvertrag Zimmer 2\nEmpfänger: max@beispiel.de, erika@beispiel.de\nFelder: 2\nBetreff: Bitte unterschreiben\nText: Hallo Max, hallo Erika,\nbitte unterschreibt den Vertrag bis zum 10.01.2027.\nPrüfen: https://boese.beispiel.de/x\nPrüfen: https://dochub.com/erika/abc/mietvertrag\nNoch 2 von 3 Dokumenten in diesem Monat frei.' } });
  for (const [w, h] of [[1440, 900], [1280, 800], [390, 844], [844, 390]]) {
    const page = await open(`/c/${chat.id}`, w, h); const card = page.locator('.zt-page .zt-card').first(); await card.waitFor();
    assert.match(await card.innerText(), /max@beispiel\.de/); assert.doesNotMatch(await card.innerText(), /0123456789abcdef/);
    assert.deepEqual(await card.locator('a').evaluateAll((l) => l.map((a) => a.href)), ['https://dochub.com/erika/abc/mietvertrag'], 'an address in the message is no link');
    await card.getByRole('button', { name: 'Zur Unterschrift senden' }).waitFor();
    assert.equal(await card.locator('textarea, input[type="text"]').count(), 0);
    assert.equal(await card.getByRole('button', { name: /immer/i }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no sideways scrolling at ${w}`);
    await card.scrollIntoViewIfNeeded(); await shot(page, `dochub-card-${w}`); assert.deepEqual(page.errors, []); await page.context().close();
  }
});
