'use strict';
/** Browser setup of the browser test files: seeded app, pages under /properties, screenshots (SHOTS=<folder>), overflow. */
const { before, after } = require('node:test');
const path = require('node:path');
const { startApp, tmpDir } = require('./helpers');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* not installed here */ }
const skip = chromium ? false : 'Playwright ist nicht installiert';

process.env.DATA_DIR = tmpDir();
const me = { email: 'erika@beispiel.de' };
const routes = []; // further routes of the browser context, e.g. the fake BH Versand of browser-stubs.js
const headers = { 'x-user-email': me.email, 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };
let t; let browser; const errors = [];

before(async () => {
  if (!chromium) return;
  require('./seed')(me);
  t = await startApp();
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); await t?.close(); });

// the app is mounted under /properties behind the proxy; here the prefix is stripped on the way
async function visit(url, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: headers, hasTouch: width < 500, isMobile: width < 500 });
  await context.route('**/properties/**', (route) => route.continue({ url: route.request().url().replace('/properties', '') }));
  for (const [pattern, handler] of routes) await context.route(pattern, handler);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /\b(Reference|Type|Range|Syntax)Error\b/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${t.base}/properties${url}`);
  return page;
}
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : null);
/** Elements that stick out to the side, except in areas that are meant to scroll. */
const overflow = (page) => page.evaluate(() => {
  const wide = document.documentElement.clientWidth;
  const out = [...document.querySelectorAll('body *')].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > wide + 1 && !el.closest('.bhlp-chips, .pr-tabs, .bhs-crumbs')).map((el) => el.className || el.tagName);
  for (const el of document.querySelectorAll('.bhdt-scroll, .bh-sd-body, .bh-rm-body, .bhlp-toolbar, .bhs-main')) if (el.scrollWidth > el.clientWidth + 1) out.push(`scroll ${el.className}`);
  return [...new Set(out)].slice(0, 8);
});

/** The one main button of the statement dialog stands at its foot. */
const step = (page, name) => page.locator('.pr-nk-foot [data-main]').getByRole('button', { name, exact: true });
/** A step of the statement dialog by its number in the stepper. */
const goto = (page, key) => page.locator(`.pr-nk-steps [data-step="${key}"]`).click();

/** What is rarely needed stands under "Weitere" in the statement dialog. */
async function more(page, name) {
  const menu = page.locator('.pr-nk-menu > summary'); // a single action stands there itself
  if (await menu.count()) await menu.click();
  await page.locator('[data-menu]').getByRole('button', { name }).click();
}

module.exports = { skip, me, errors, visit, shot, overflow, more, step, goto, routes, base: () => t.base };
