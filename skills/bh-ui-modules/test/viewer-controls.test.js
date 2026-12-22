'use strict';
/** BHDocumentViewer: thumbnails, several documents, pictures, errors, keys, touch, full screen, print, download, freeing. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./fixture');

let app;
before(async () => { app = await start(); });
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => {
  if (!app) return t.skip('kein Playwright');
  app.errors.length = 0;
  await fn();
  assert.deepEqual(app.errors, [], 'no script errors');
});
const painted = (p, n = 1) => p.locator(`.bhdv-page[data-page="${n}"] canvas`).waitFor();
const act = (p, a) => p.click(`.bhdv-bar [data-act="${a}"]`);
const width = (p) => p.locator('.bhdv-page').first().evaluate((e) => e.offsetWidth);

run('page overview: shown on wish, drawn, click jumps, remembered', async () => {
  const p = await app.page();
  await app.open(p, ['long.pdf']);
  await painted(p);
  assert.equal(await p.locator('.bhdv-thumbs').isVisible(), false);
  await act(p, 'thumbs');
  await p.locator('.bhdv-thumb canvas').first().waitFor();
  assert.equal(await p.locator('.bhdv-thumb').count(), 60);
  assert.ok(await p.locator('.bhdv-thumb canvas').count() < 25, 'lazy');
  await p.click('.bhdv-thumb[data-go="5"]');
  await painted(p, 5);
  assert.equal(await p.inputValue('.bhdv-num'), '5');
  assert.equal(await p.locator('.bhdv-thumb.is-current').getAttribute('data-go'), '5');
  await app.open(p, ['long.pdf']);
  assert.equal(await p.locator('.bhdv-thumbs').isVisible(), true);
  await act(p, 'thumbs');
  assert.equal(await p.locator('.bhdv-thumbs').isVisible(), false);
  await p.context().close();
});

run('several documents: switch by title, pictures without pdf.js', async () => {
  app.log.length = 0;
  const p = await app.page();
  await app.open(p, ['photo.png', 'photo.jpg', 'one.pdf']);
  await painted(p);
  assert.ok(!app.log.some((u) => u.includes('pdf.min')), 'a picture needs no pdf.js');
  assert.deepEqual(await p.locator('.bhdv-tab').allTextContents(), ['photo.png', 'photo.jpg', 'one.pdf']);
  assert.equal(await p.locator('[data-act="search"]').isDisabled(), true);
  await act(p, 'rotate');
  assert.ok(await p.locator('.bhdv-page').evaluate((e) => e.offsetHeight > e.offsetWidth));
  await p.click('.bhdv-tab >> text=photo.jpg');
  await p.waitForFunction(() => window.seen.ready.length === 2);
  await painted(p);
  await p.press('.bhdv-tab[aria-selected="true"]', 'ArrowRight');
  await p.waitForFunction(() => window.seen.ready.length === 3);
  assert.equal(await p.locator('.bhdv-tab[aria-selected="true"]').textContent(), 'one.pdf');
  assert.equal(await p.locator('.bhdv-page').count(), 1);
  await p.evaluate(() => { window.viewer.show(0); window.viewer.show(2); window.viewer.show(1); });
  await p.waitForFunction(() => window.seen.ready.at(-1).index === 1);
  await painted(p);
  assert.equal(await p.locator('.bhdv-page').count(), 1, 'quick switching leaves one document');
  await p.context().close();
});

run('errors in plain words with a button to open the file', async () => {
  const p = await app.page();
  const cases = [['broken.pdf', /beschädigt/], ['missing.pdf', /nicht gefunden/], ['big.pdf', /zu groß .*35 MB/], ['other.bin', /Dateiart/]];
  for (const [name, text] of cases) {
    await app.open(p, [name]);
    assert.match(await p.locator('.bhdv-error').textContent(), text, name);
    assert.equal(await p.locator('.bhdv-open').textContent(), 'Datei öffnen');
    assert.equal(await p.locator('.bhdv-open').getAttribute('href'), `/x/doc/${name}`);
    assert.equal((await p.evaluate(() => window.seen.errors)).length, 1);
    assert.equal(await p.locator('[data-act="print"]').isDisabled(), true);
  }
  await app.open(p, ['broken.pdf', 'one.pdf']);
  await p.click('.bhdv-tab >> text=one.pdf');
  await painted(p);
  assert.equal(await p.locator('.bhdv-note').isVisible(), false);
  await p.context().close();
});

run('keys: zoom, first and last page, search, rotate', async () => {
  const p = await app.page();
  await app.open(p, ['long.pdf']);
  await painted(p);
  await p.focus('.bhdv-scroll');
  const start0 = await width(p);
  await p.keyboard.press('-');
  assert.ok(await width(p) < start0);
  await p.keyboard.press('0');
  assert.equal(await width(p), start0);
  await p.keyboard.press('End');
  assert.equal(await p.inputValue('.bhdv-num'), '60');
  await p.keyboard.press('Home');
  assert.equal(await p.inputValue('.bhdv-num'), '1');
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.inputValue('.bhdv-num'), '2');
  await p.keyboard.press('Control+f');
  assert.equal(await p.evaluate(() => document.activeElement.className), 'bhdv-query');
  await p.keyboard.type('r0');
  assert.equal(await p.inputValue('.bhdv-query'), 'r0', 'no shortcuts inside a field');
  const prevented = await p.evaluate(() => { const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.querySelector('.bhdv-query').dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(prevented, true, 'Escape closes the search and goes no further');
  assert.equal(await p.locator('.bhdv-find').isVisible(), false);
  await p.context().close();
});

run('full screen on and off', async () => {
  const p = await app.page();
  await app.open(p, ['one.pdf']);
  await act(p, 'full');
  await p.waitForFunction(() => document.fullscreenElement?.className.includes('bhdv') || !!document.querySelector('.bhdv-full'));
  await act(p, 'full');
  await p.waitForFunction(() => !document.fullscreenElement && !document.querySelector('.bhdv-full'));
  await p.evaluate(() => { document.querySelector('.bhdv').requestFullscreen = undefined; });
  await act(p, 'full');
  assert.equal(await p.locator('.bhdv-full').count(), 1, 'fallback for phones without the browser feature');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.bhdv-full').count(), 0);
  await p.context().close();
});

run('download with the name, print through a hidden frame', async () => {
  const p = await app.page();
  await app.open(p, ['one.pdf']);
  const [download] = await Promise.all([p.waitForEvent('download'), act(p, 'download')]);
  assert.equal(download.suggestedFilename(), 'one.pdf');
  await act(p, 'print');
  assert.match(await p.locator('iframe.bhdv-print').getAttribute('src'), /^blob:/);
  await p.context().close();
});

run('two fingers zoom on touch screens, large targets', async () => {
  const p = await app.page({ width: 390, height: 780, touch: true });
  await app.open(p, ['one.pdf']);
  await painted(p);
  const before1 = await width(p);
  const cdp = await p.context().newCDPSession(p);
  const box = await p.locator('.bhdv-scroll').boundingBox();
  const at = (gap) => [{ x: box.x + box.width / 2 - gap, y: box.y + 200, id: 1 }, { x: box.x + box.width / 2 + gap, y: box.y + 200, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(40) });
  for (const gap of [50, 65, 80]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(gap) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForFunction((w) => document.querySelector('.bhdv-page').offsetWidth > w * 1.5, before1);
  assert.equal(await p.locator('.bhdv-content').evaluate((e) => e.style.transform), '');
  const small = await p.locator('.bhdv-bar button').evaluateAll((all) => all.filter((b) => b.offsetWidth < 44 || b.offsetHeight < 44).length);
  assert.equal(small, 0);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out');
  const rows = await p.locator('.bhdv-bar button').evaluateAll((all) => new Set(all.map((b) => Math.round(b.getBoundingClientRect().top))).size);
  assert.equal(rows, 2, 'two tidy rows on the phone');
  await app.open(p, ['long.pdf']);
  await painted(p);
  await act(p, 'thumbs');
  await p.click('.bhdv-thumb[data-go="3"]');
  await painted(p, 3);
  assert.equal(await p.locator('.bhdv-thumbs').isVisible(), false, 'the overview makes way');
  await p.context().close();
});

run('destroy frees worker and canvases; a host taken off the page does the same; attach keeps the document', async () => {
  const p = await app.page();
  await app.open(p, ['long.pdf']);
  await painted(p);
  assert.equal(p.workers().length, 1);
  await p.evaluate(() => window.viewer.page(7));
  await painted(p, 7);
  const kept = await p.evaluate(() => { // the page around is redrawn
    const main = document.getElementById('bhs-main');
    main.innerHTML = '<div id="host"></div>';
    return window.viewer.attach(document.getElementById('host'));
  });
  assert.equal(kept, true);
  await p.waitForTimeout(300);
  assert.equal(await p.inputValue('.bhdv-num'), '7');
  assert.equal(await p.evaluate(() => window.seen.ready.length), 1, 'not loaded again');
  await p.evaluate(() => window.viewer.destroy());
  assert.equal(await p.locator('.bhdv').count(), 0);
  await p.waitForFunction(() => true);
  for (let i = 0; i < 40 && p.workers().length; i += 1) await p.waitForTimeout(100);
  assert.equal(p.workers().length, 0);
  await app.open(p, ['one.pdf']);
  await painted(p);
  await p.evaluate(() => { document.getElementById('host').remove(); });
  for (let i = 0; i < 40 && p.workers().length; i += 1) await p.waitForTimeout(100);
  assert.equal(p.workers().length, 0);
  assert.equal(await p.evaluate(() => window.viewer.attach(document.body)), false);
  await p.context().close();
});
