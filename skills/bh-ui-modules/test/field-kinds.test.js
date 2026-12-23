'use strict';
/** Fields that say what they hold: pickers for date and time, euro and IBAN in the usual form; the app hears it like typing. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'modules', name), 'utf8');
let browser;
before(async () => { try { browser = await require('playwright').chromium.launch(); } catch { browser = null; } });
after(() => browser?.close());

async function open(html) {
  const page = await browser.newPage();
  await page.setContent(`<style>${read('bh-field-kinds.css')}</style><div id="host"></div>`);
  await page.addScriptTag({ content: read('bh-field-kinds.js') });
  await page.evaluate((x) => {
    window.seen = [];
    HTMLInputElement.prototype.showPicker = function show() { window.opened = this.value; };
    const host = document.getElementById('host');
    host.innerHTML = x;
    for (const type of ['input', 'change']) host.addEventListener(type, (e) => window.seen.push(`${type}:${e.target.name}:${e.target.value}`));
    host.querySelector('input').focus();
  }, html);
  return page;
}

test('date and time, drawn later: the picker opens at the value and writes it once; name and focus stay; disabled has none', async (t) => {
  if (!browser) return t.skip('kein Playwright');
  const page = await open('<label>Versendet am<input name="on" value="05.01.2027" placeholder="TT.MM.JJJJ"></label><label>Uhrzeit<input name="at" value="9:30" data-kind="time"></label>');
  assert.equal(await page.evaluate(() => document.activeElement.name), 'on');
  const cases = [['Versendet am', 0, '2027-01-05', '2027-02-13', '13.02.2027', 'on'], ['Uhrzeit', 1, '09:30', '14:05', '14:05', 'at']];
  for (const [label, at, opened, pick, shown, name] of cases) {
    const icon = page.locator('.bh-kind-sign').nth(at);
    await icon.click();
    assert.equal(await page.evaluate(() => window.opened), opened);
    await page.evaluate(() => { window.seen.length = 0; });
    await icon.locator('input').evaluate((x, v) => { x.value = v; for (const type of ['input', 'change']) x.dispatchEvent(new Event(type, { bubbles: true })); }, pick);
    assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), shown);
    assert.deepEqual(await page.evaluate(() => window.seen), [`input:${name}:${shown}`, `change:${name}:${shown}`]);
  }
  await page.getByLabel('Uhrzeit', { exact: true }).evaluate((x) => { x.disabled = true; });
  assert.equal(await page.locator('.bh-kind-sign').nth(1).isVisible(), false);
});

test('typed values get the usual form when the field is left, before the app reads them; what does not fit stays', async (t) => {
  if (!browser) return t.skip('kein Playwright');
  const page = await open('<input name="euro" data-kind="euro"><input name="iban" data-kind="iban"><input name="date" data-kind="date"><input name="time" data-kind="time"><input name="end">');
  const typed = [['euro', '1234,5', '1.234,50'], ['euro', '-0012 €', '-12,00'], ['euro', '1.234.567,89', '1.234.567,89'], ['euro', '12.34', '12.34'], ['euro', 'viel', 'viel'],
    ['iban', 'de02120300000000202051', 'DE02 1203 0000 0000 2020 51'], ['iban', 'DE1', 'DE1'], ['date', '5.1.2027', '05.01.2027'], ['date', '05012027', '05.01.2027'], ['date', '5.13.2027', '5.13.2027'], ['date', '5.1.27', '5.1.27'],
    ['time', '930', '09:30'], ['time', '9 Uhr', '09:00'], ['time', '25:00', '25:00']];
  for (const [name, text, want] of typed) {
    await page.locator(`[name=${name}]`).fill(text);
    await page.locator('[name=end]').focus();
    assert.equal(await page.locator(`[name=${name}]`).inputValue(), want, `${name}: ${text}`);
    assert.equal((await page.evaluate(() => window.seen.at(-1))), `change:${name}:${want}`);
  }
  assert.equal(await page.locator('[name=euro]').getAttribute('placeholder'), '0,00');
});
