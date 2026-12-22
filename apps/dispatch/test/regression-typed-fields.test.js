'use strict';
/** In a real browser (22.12.2026): typed recipient fields after a change on the server, and a run status that cannot be read. Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');
const { make, ready, web, reset, PERSON } = require('./fixture');

let app;
before(async () => { app = await start(); if (app) reset(); });
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const until = async (page, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(100); } assert.fail('Zustand nicht erreicht'); };

run('Empfänger auf dem Server geändert: Getipptes landet nicht bei der anderen Person, sondern steht im Hinweis', async () => {
  const s = await make();
  const page = await app.page(); await page.go(`/s/${s.number}`);
  await page.click('[data-fold="mail"] > summary'); await page.click('[data-fold="people"] > summary');
  await page.fill('input[name="email-0"]', 'getippt@beispiel.de');
  await page.fill('textarea[name="body"]', 'Mein Text');
  await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, recipients: [{ ...PERSON, name: 'Max Beispiel', email: 'max@beispiel.de' }] });
  await page.click('[data-way="post"]'); // answers with a conflict and draws the shipment again
  await until(page, async () => (await page.inputValue('input[name="name-0"]')) === 'Max Beispiel');
  assert.equal(await page.inputValue('input[name="email-0"]'), 'max@beispiel.de');
  assert.match(await page.textContent('[data-dropped]'), /Nicht übernommen.*E-Mail.*getippt@beispiel\.de/);
  assert.equal(await page.inputValue('textarea[name="body"]'), 'Mein Text', 'the text stays');
  await page.context().close();
});

run('Status dauerhaft nicht abrufbar: nach wenigen Versuchen Schluss mit Hinweis', async () => {
  reset();
  const s = await ready({ amount_cents: 40000 });
  const page = await app.page(); await page.go(`/s/${s.number}`);
  let asked = 0;
  await page.route('**/api/run**', (r) => { asked += 1; return r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"weg"}' }); });
  await page.route('**/api/send', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ started: true, checking: true, run: 'x' }) }));
  await page.click('[data-send-one]'); await page.getByRole('button', { name: 'Verbindlich versenden' }).click();
  await page.getByRole('heading', { name: 'Status nicht abrufbar' }).waitFor({ timeout: 20000 });
  assert.match(await page.textContent('dialog'), /Status nicht abrufbar, Seite neu laden/);
  const at = asked; await page.waitForTimeout(4500);
  assert.equal(asked, at, 'no more requests');
  await page.context().close();
});
