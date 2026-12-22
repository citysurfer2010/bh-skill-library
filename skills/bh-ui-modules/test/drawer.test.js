'use strict';
/** BHSideDrawer in a real browser: width by mouse and keys, limits, memory per app, reset, phone, Escape. */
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
const open = (p, o = {}) => p.evaluate((x) => BHSideDrawer.open({ title: 'Sendung', body: '<p>Inhalt</p>', storageKey: 'demo', ...x }), o);
const width = (p) => p.locator('.bh-sd-panel').evaluate((e) => e.offsetWidth);
const stored = (p) => p.evaluate(() => localStorage.getItem('demo@/x'));
async function drag(p, toX) {
  const box = await p.locator('.bh-sd-grip').boundingBox();
  await p.mouse.move(box.x + 4, 300); await p.mouse.down();
  await p.mouse.move(toX, 300, { steps: 4 }); await p.mouse.up();
}

run('dragged with the mouse, between 360 px and 80 %, remembered for this app', async () => {
  const p = await app.page({ width: 1440 });
  await open(p);
  assert.equal(await width(p), 480);
  await drag(p, 800);
  assert.equal(await width(p), 640);
  assert.equal(await stored(p), '640');
  await drag(p, 1400);
  assert.equal(await width(p), 360);
  await drag(p, 10);
  assert.equal(await width(p), 1152);
  assert.equal(await p.locator('.bh-sd-grip').getAttribute('aria-valuenow'), '1152');
  await p.reload();
  await open(p);
  assert.equal(await width(p), 1152);
  await p.setViewportSize({ width: 1000, height: 800 });
  await p.waitForFunction(() => document.querySelector('.bh-sd-panel').offsetWidth === 800);
  await p.setViewportSize({ width: 1440, height: 800 });
  await p.waitForFunction(() => document.querySelector('.bh-sd-panel').offsetWidth === 1152);
  await p.evaluate(() => { BHSideDrawer.close(); window.APP_BASE = '/y'; });
  await open(p);
  assert.equal(await width(p), 480, 'another app has its own width');
  await p.evaluate(() => { BHSideDrawer.close(); localStorage.setItem('demo', '600'); });
  await open(p);
  assert.equal(await width(p), 600, 'a width stored by the version before is still read');
  await p.context().close();
});

run('double click and Enter put the width back, the width of the caller too', async () => {
  const p = await app.page({ width: 1440 });
  await open(p);
  await drag(p, 700);
  await p.dblclick('.bh-sd-grip');
  assert.equal(await width(p), 480);
  assert.equal(await stored(p), null);
  await p.evaluate(() => BHSideDrawer.close());
  await open(p, { width: 700 });
  assert.equal(await width(p), 700);
  await drag(p, 500);
  await p.focus('.bh-sd-grip'); await p.keyboard.press('Enter');
  assert.equal(await width(p), 700);
  await p.context().close();
});

run('keys: arrows 24 px, Home widest, End narrowest', async () => {
  const p = await app.page({ width: 1440 });
  await open(p);
  await p.focus('.bh-sd-grip');
  await p.keyboard.press('ArrowLeft'); assert.equal(await width(p), 504);
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); assert.equal(await width(p), 456);
  await p.keyboard.press('Home'); assert.equal(await width(p), 1152);
  await p.keyboard.press('End'); assert.equal(await width(p), 360);
  assert.equal(await stored(p), '360');
  await p.context().close();
});

run('phone: full screen with „Zurück“, no grip; Escape closes unless someone inside used it', async () => {
  const p = await app.page({ width: 390, height: 780, touch: true });
  await open(p);
  assert.equal(await width(p), 390);
  assert.equal(await p.locator('.bh-sd-grip').isVisible(), false);
  assert.equal(await p.locator('.bh-sd-back').isVisible(), true);
  await p.context().close();
  const q = await app.page();
  await open(q, { body: '<div id="host"></div>' });
  await app.open(q, ['one.pdf']);
  await q.click('.bhdv-bar [data-act="search"]');
  await q.keyboard.press('Escape');
  assert.equal(await q.locator('.bh-sd-panel').count(), 1);
  assert.equal(await q.locator('.bhdv-find').isVisible(), false);
  await q.keyboard.press('Escape');
  assert.equal(await q.locator('.bh-sd-panel').count(), 0);
  await q.context().close();
});

run('the page makes room for the panel, a very wide one lies over it', async () => {
  const p = await app.page({ width: 1440 });
  const room = () => p.evaluate(() => parseFloat(getComputedStyle(document.getElementById('bhs-main')).paddingRight));
  await open(p);
  assert.equal(await room(), 480);
  await p.focus('.bh-sd-grip'); await p.keyboard.press('Home');
  assert.equal(await room(), 560);
  await p.context().close();
});

run('a drawn document follows the width of the panel', async () => {
  const p = await app.page({ width: 1440, height: 900 });
  await open(p, { body: '<div id="host"></div>' });
  await app.open(p, ['one.pdf']);
  await p.locator('.bhdv-page canvas').waitFor();
  const narrow = await p.locator('.bhdv-page').evaluate((e) => e.offsetWidth);
  await drag(p, 600);
  await p.waitForFunction((w) => document.querySelector('.bhdv-page').offsetWidth > w + 300, narrow);
  await p.context().close();
});

run('BHSideColumn: a column of the page, same limits and keys, back to the stylesheet width', async () => {
  const p = await app.page({ width: 1440 });
  const make = () => p.evaluate(() => {
    document.getElementById('bhs-main').innerHTML = '<div id="grid"><div></div><div id="side">Angaben</div></div>';
    const grid = document.getElementById('grid');
    Object.assign(grid.style, { position: 'relative', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 440px', height: '600px' });
    BHSideColumn.attach({ column: document.getElementById('side'), storageKey: 'record', onWidth: (w) => { grid.style.gridTemplateColumns = `minmax(0, 1fr) ${w || 440}px`; } });
  });
  const w = () => p.locator('#side').evaluate((e) => e.offsetWidth);
  await make();
  assert.equal(await w(), 440);
  const box = await p.locator('.bh-sc-grip').boundingBox();
  await p.mouse.move(box.x + 4, 300); await p.mouse.down(); await p.mouse.move(800, 300, { steps: 4 }); await p.mouse.up();
  assert.equal(await w(), 640);
  await p.reload(); await make();
  assert.equal(await w(), 640, 'remembered');
  await p.focus('.bh-sc-grip');
  await p.keyboard.press('Home'); assert.equal(await w(), 1152);
  await p.keyboard.press('End'); assert.equal(await w(), 360);
  await p.keyboard.press('ArrowLeft'); assert.equal(await w(), 384);
  await p.dblclick('.bh-sc-grip');
  assert.equal(await w(), 440);
  assert.equal(await p.evaluate(() => localStorage.getItem('record@/x')), null);
  await p.setViewportSize({ width: 390, height: 780 });
  assert.equal(await p.locator('.bh-sc-grip').isVisible(), false);
  await p.evaluate(() => { document.getElementById('grid').remove(); });
  await p.waitForFunction(() => !document.querySelector('.bh-sc-grip'));
  await p.context().close();
});
