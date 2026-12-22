'use strict';
/** BHDocumentViewer in a real browser with invented files. Skipped without Playwright. */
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
const canvases = (p) => p.locator('.bhdv-page canvas').count();
const zoom = (p) => p.locator('.bhdv-zoom').textContent();
const pageWidth = (p) => p.locator('.bhdv-page').first().evaluate((e) => e.offsetWidth);
const act = (p, a) => p.click(`.bhdv-bar [data-act="${a}"]`);
const painted = (p, n = 1) => p.locator(`.bhdv-page[data-page="${n}"] canvas`).waitFor();

run('one page: drawn, numbered, text can be marked and copied; pdf.js only with the first PDF', async () => {
  app.log.length = 0;
  const p = await app.page();
  assert.ok(!app.log.some((u) => u.includes('pdf.min')), 'not loaded with the page');
  await app.open(p, ['one.pdf']);
  await painted(p);
  assert.equal(await p.locator('.bhdv-total').textContent(), 'von 1');
  assert.deepEqual(await p.evaluate(() => window.seen.ready), [{ index: 0, pages: 1 }]);
  assert.ok(app.log.includes('/vendor/pdfjs/legacy/build/pdf.worker.min.mjs'), 'worker from the own address');
  assert.equal(await p.locator('[data-act="thumbs"]').isDisabled(), true);
  assert.equal(await p.locator('[role="tab"], [role="tablist"]').count(), 0); // one document: no tabs at all
  await p.locator('.bhdv-text span', { hasText: 'Erika Mustermann' }).waitFor();
  const marked = await p.evaluate(() => {
    const span = [...document.querySelectorAll('.bhdv-text span')].find((s) => s.textContent.includes('Erika'));
    const range = document.createRange(); range.selectNodeContents(span);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    return getSelection().toString();
  });
  assert.match(marked, /Erika Mustermann, erika@beispiel\.de/);
  await p.context().close();
});

run('the text lies on the drawn letters', async () => {
  const p = await app.page();
  for (const name of ['one.pdf', 'turned.pdf']) {
    await app.open(p, [name]);
    await p.locator('.bhdv-text span', { hasText: 'Erika' }).waitFor();
    const dark = await p.evaluate(() => {
      const span = [...document.querySelectorAll('.bhdv-text span')].find((s) => s.textContent.includes('Erika'));
      const canvas = document.querySelector('.bhdv-page canvas');
      const c = canvas.getBoundingClientRect(); const r = span.getBoundingClientRect(); const k = canvas.width / c.width;
      const data = canvas.getContext('2d').getImageData((r.left - c.left) * k, (r.top - c.top) * k, r.width * k, r.height * k).data;
      let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 128) n += 1;
      return { share: n / (data.length / 4), inside: r.left >= c.left - 2 && r.right <= c.right + 2 && r.top >= c.top - 2 && r.bottom <= c.bottom + 2 && Math.max(r.width, r.height) > 100, upright: r.height > r.width };
    });
    assert.ok(dark.inside, `${name}: span inside the page`);
    assert.equal(dark.upright, name === 'turned.pdf', `${name}: the line runs as drawn`);
    assert.ok(dark.share > 0.05, `${name}: ink under the text (${dark.share})`);
  }
  await p.context().close();
});

run('60 pages: only the near ones are drawn, jump to a page, far ones are freed', async () => {
  const p = await app.page();
  await app.open(p, ['long.pdf']);
  await painted(p);
  assert.equal(await p.locator('.bhdv-page').count(), 60);
  assert.ok(await canvases(p) <= 6, 'lazy');
  await p.fill('.bhdv-num', '40'); await p.press('.bhdv-num', 'Enter');
  await painted(p, 40);
  assert.equal(await p.inputValue('.bhdv-num'), '40');
  await p.locator('.bhdv-page[data-page="1"] canvas').waitFor({ state: 'detached' });
  await p.evaluate(() => window.viewer.page(60));
  await painted(p, 60);
  assert.equal(await p.inputValue('.bhdv-num'), '60');
  assert.ok(await canvases(p) <= 8, `memory stays bounded: ${await canvases(p)}`);
  await p.evaluate(() => { document.querySelector('.bhdv-scroll').scrollTop = 0; });
  await painted(p, 1);
  assert.equal(await p.inputValue('.bhdv-num'), '1');
  await p.fill('.bhdv-num', '999'); await p.press('.bhdv-num', 'Enter');
  assert.equal(await p.inputValue('.bhdv-num'), '60', 'limited to the last page');
  await p.context().close();
});

run('zoom: buttons, width, whole page; remembered per person', async () => {
  const p = await app.page();
  await app.open(p, ['one.pdf'], { user: 'erika@beispiel.de' });
  await painted(p);
  const wide = await pageWidth(p);
  assert.ok(wide > 900, `fits the width: ${wide}`);
  await act(p, 'page');
  const whole = await p.evaluate(() => ({ page: document.querySelector('.bhdv-page').offsetHeight, room: document.querySelector('.bhdv-scroll').clientHeight }));
  assert.ok(whole.page <= whole.room, 'whole page visible');
  const small = await pageWidth(p);
  await act(p, 'in');
  assert.ok(await pageWidth(p) > small);
  const label = await zoom(p);
  await act(p, 'out');
  assert.notEqual(await zoom(p), label);
  await p.keyboard.press('+');
  const kept = await zoom(p);
  await p.reload();
  await app.open(p, ['one.pdf'], { user: 'erika@beispiel.de' });
  assert.equal(await zoom(p), kept);
  await app.open(p, ['one.pdf'], { user: 'max@beispiel.de' });
  assert.equal(await p.locator('[data-act="width"]').getAttribute('aria-pressed'), 'true');
  await p.context().close();
});

run('search: hits counted, jumped to and marked; says so when there is no text', async () => {
  const p = await app.page();
  await app.open(p, ['long.pdf']);
  await painted(p);
  await act(p, 'search');
  await p.fill('.bhdv-query', 'kaminkehrer');
  await p.locator('.bhdv-hits', { hasText: '1 von 1' }).waitFor();
  await p.locator('mark.is-current').waitFor();
  assert.equal(await p.locator('mark.is-current').textContent(), 'Kaminkehrer');
  await p.fill('.bhdv-query', 'Musterstraße');
  await p.locator('.bhdv-hits', { hasText: 'von 60' }).waitFor();
  await p.press('.bhdv-query', 'Enter');
  await p.locator('.bhdv-hits', { hasText: '2 von 60' }).waitFor();
  await painted(p, 2);
  await p.locator('.bhdv-page[data-page="2"] mark.is-current').waitFor();
  await p.press('.bhdv-query', 'Shift+Enter');
  await p.locator('.bhdv-hits', { hasText: '1 von 60' }).waitFor();
  await p.fill('.bhdv-query', 'gibtesnicht');
  await p.locator('.bhdv-hits', { hasText: 'Keine Treffer' }).waitFor();
  assert.equal(await p.locator('mark').count(), 0);
  await p.press('.bhdv-query', 'Escape');
  assert.equal(await p.locator('.bhdv-find').isVisible(), false);
  await app.open(p, ['plain.pdf']);
  await act(p, 'search'); await p.fill('.bhdv-query', 'x');
  await p.locator('.bhdv-hits', { hasText: 'Kein durchsuchbarer Text' }).waitFor();
  await p.context().close();
});

run('a turned page stands as turned, the button turns it further', async () => {
  const p = await app.page();
  const shape = () => p.locator('.bhdv-page').first().evaluate((e) => e.offsetWidth / e.offsetHeight);
  await app.open(p, ['turned.pdf']);
  await painted(p);
  assert.ok(await shape() > 1.3, 'landscape');
  await act(p, 'rotate');
  assert.ok(await shape() < 0.8, 'portrait');
  await p.waitForFunction(() => { const c = document.querySelector('.bhdv-page canvas'); return c && c.width < c.height; });
  await p.context().close();
});

run('sharp on dense screens', async () => {
  const p = await app.page({ dpr: 2 });
  await app.open(p, ['one.pdf']);
  await painted(p);
  const k = await p.locator('.bhdv-page canvas').evaluate((c) => c.width / c.clientWidth);
  assert.ok(Math.abs(k - 2) < 0.05, `ratio ${k}`);
  await p.context().close();
});
