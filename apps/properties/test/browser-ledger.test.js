'use strict';
/**
 * Browser: the dialogs of the tenant accounts. Splitting a payment can be undone part by part and says what is left; setting
 * up names the months it leaves out. Needs Playwright; skipped where it is not installed.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const { startApp } = require('./helpers');
const run = require('../lib/ledger-run');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* not installed here */ }
const skip = chromium ? false : 'Playwright ist nicht installiert';
const today = new Date().toISOString().slice(0, 10);
let app; let browser; let page; let kept; let fresh;

before(async () => {
  if (!chromium) return;
  await x.startBank();
  kept = x.tenancy({ name: 'Max Mustermann', start: '2025-01-01', end: null });
  x.switchedOn(today);
  fresh = x.tenancy({ name: 'Paul Beispiel', start: '2025-01-01', end: null });
  require('../lib/ledger-account-settings').save(kept.number, { version: 0, ledger_from: '2025-01' }, x.me);
  x.pay(kept, today, 45000, { counterparty: 'Amt Musterstadt', from: x.iban(821), text: 'Leistungen' });
  x.pay(fresh, today, 95000, { counterparty: 'Paul Beispiel', from: x.iban(822) });
  await run.run({}, x.me);
  app = await startApp();
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'x-user-email': x.me.email, 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' } });
  await context.route('**/properties/**', (r) => r.continue({ url: r.request().url().replace('/properties', '') }));
  page = await context.newPage();
});
after(async () => { if (!chromium) return; await browser?.close(); await app?.close(); x.stopBank(); });

test('Aufteilen: der Rest steht dabei, ein weiterer Teil lässt sich entfernen', { skip }, async () => {
  await page.goto(`${app.base}/properties/ledger/payments`);
  await page.locator('.ld-card', { hasText: 'Amt Musterstadt' }).getByRole('link', { name: 'Anderes Mietverhältnis oder aufteilen' }).click();
  await page.locator('input[name="amount0"]').fill('400');
  assert.match(await page.locator('[data-rest]').textContent(), /Noch zu verteilen: 50,00/);
  await page.getByRole('button', { name: 'Aufteilen: weiteren Teil' }).click();
  assert.equal(await page.locator('input[name="amount1"]').inputValue(), '50,00');
  assert.match(await page.locator('[data-rest]').textContent(), /Noch zu verteilen: 0,00/);
  await page.getByRole('button', { name: 'Diesen Teil entfernen' }).click();
  assert.equal(await page.locator('.ld-part').count(), 1);
});

test('Einrichten nennt die ausgelassenen Monate und bietet den Vertragsbeginn an', { skip }, async () => {
  await page.goto(`${app.base}/properties/ledger/${fresh.number}`);
  await page.getByText(/Vertragsbeginn 01\.2025\. Für 01\.2025 bis .* diese Monate zählen nicht mit\./).waitFor();
  await page.getByRole('button', { name: 'Ab Vertragsbeginn' }).click();
  await page.locator('.ld-account').waitFor();
  await page.getByText('01.2025', { exact: true }).first().waitFor();
});

test('Zuzuordnen: „Mehr laden“ holt die nächsten Zahlungen', { skip }, async () => {
  for (let i = 0; i < 101; i += 1) x.pay(kept, today, 100 + i, { counterparty: 'Erika Beispiel', from: x.iban(823), text: 'Flohmarkt' });
  await run.run({}, x.me);
  await page.goto(`${app.base}/properties/ledger/payments`);
  await page.locator('.ld-card').nth(99).waitFor();
  assert.equal(await page.locator('.ld-card').count(), 100);
  await page.getByRole('button', { name: 'Mehr laden' }).click();
  await page.locator('.ld-card').nth(100).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Mehr laden' }).count(), 0);
});
