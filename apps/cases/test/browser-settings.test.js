'use strict';
/** In a real browser: the settings of a type are words and choices, no program text; saving without a change changes nothing. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');

let app;
before(async () => { app = await start(); });
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const damage = async () => (await app.api('GET', '/api/case-types')).types.find((t) => t.key === 'damage');
const open = async (width = 1440, height = 900) => {
  const page = await app.page(width, height); await page.go('/settings');
  await page.locator('[data-type="damage"]').click();
  await page.locator('dialog [data-rows="fields"]').waitFor();
  return page;
};
const save = async (page) => { await page.locator('dialog [type="submit"]').click(); await page.locator('dialog').waitFor({ state: 'detached' }); };

run('no program text; names and kinds in German; saving unchanged keeps every field, status and sub type', async () => {
  const before = await damage();
  const page = await open(390, 844);
  const seen = await page.evaluate(() => [document.querySelector('dialog').innerText, ...[...document.querySelectorAll('dialog input, dialog textarea')].map((x) => x.value)].join('\n'));
  for (const bad of ['|', 'kuerzel', 'Kürzel', 'damage_date', 'choice', 'in_progress']) assert.ok(!seen.includes(bad), bad);
  assert.match(seen, /Schadensdatum/);
  assert.match(await page.locator('dialog [data-rows="fields"]').innerText(), /Datum[\s\S]*Kontakt[\s\S]*Auswahl/);
  assert.match(await page.locator('dialog [data-icon]').innerText(), /Werkzeug/);
  assert.ok(await page.locator('dialog [type="submit"]').evaluate((b) => b.getBoundingClientRect().bottom <= window.innerHeight), 'the foot of the dialog stays in view');
  await save(page);
  assert.deepEqual(await damage(), before);
  await page.context().close();
});

run('"Feld hinzufügen" adds a field with its own short name; the others stay', async () => {
  const before = await damage();
  const page = await open();
  await page.getByRole('button', { name: 'Feld hinzufügen' }).click();
  await page.locator('dialog [data-rows="fields"] [data-row]').last().locator('[data-label]').fill('Zählernummer');
  await save(page);
  const next = await damage();
  assert.deepEqual(next.fields.slice(0, -1), before.fields);
  assert.deepEqual(next.fields.at(-1), { key: 'zaehlernummer', label: 'Zählernummer', kind: 'text' });
  assert.deepEqual(app.errors, []);
  await page.context().close();
});
