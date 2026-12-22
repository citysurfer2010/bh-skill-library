'use strict';
/**
 * Browser: saving never redraws the panel (typed amounts and focus survive), a late answer never writes into another
 * record, and nothing overflows at 1440, 1280 and on the phone. Needs Playwright; skipped where it is not installed.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, errors, visit, shot, overflow } = require('./browser-app');

test('nach dem Speichern bleiben Eingabe, Fokus, Panel und Modal stehen; nur Berechnetes ändert sich', { skip }, async () => {
  const page = await visit('/units/U-0001?tab=costs', 1440, 900);
  await page.locator('.bh-sd-body .pr-box').first().waitFor();
  await page.evaluate(() => { document.querySelector('.bh-sd-body').firstElementChild.marker = 'same'; });
  await page.locator('.pr-box', { hasText: 'Kostenposten' }).first().getByRole('button', { name: 'Neu' }).click();
  await page.locator('.bh-modal [data-pick="cost_type"] button').click();
  await page.getByRole('option', { name: 'Aufzug' }).click();
  await page.locator('.bh-modal input[name="amount_cents"]').fill('123,45');
  await page.locator('.bh-modal [type="submit"]').click();
  await page.locator('.pr-row', { hasText: 'Aufzug' }).filter({ hasText: '123,45 €' }).waitFor();
  assert.equal(await page.evaluate(() => document.querySelector('.bh-sd-body').firstElementChild.marker), 'same');
  const lastYear = new Date().getFullYear() - 1;
  await page.locator(`[data-block^="years"] a[href="/properties/statements/RA-0001/${lastYear}"]`).click();
  await page.locator('.bh-rm .pr-calc').getByText('Aufzug').waitFor();
  await page.locator('[data-inputs] > summary').click();
  const paid = page.locator('input[name="paid"]');
  await paid.fill('1.2');
  await paid.focus();
  await page.evaluate(() => { document.querySelector('input[name="paid"]').marker = 'same'; return PropStatementModal.refresh(); });
  assert.equal(await paid.inputValue(), '1.2');
  assert.equal(await page.evaluate(() => `${document.activeElement.name}${document.activeElement.marker}`), 'paidsame');
  await page.context().close();
});

test('eine späte Antwort schreibt nicht in den nächsten Datensatz', { skip }, async () => {
  const page = await visit('/units', 1440, 900);
  await page.locator('.bhdt tbody tr a').first().waitFor();
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/dossiers/unit/U-0001', async (route) => { await held; await route.continue({ url: route.request().url().replace('/properties', '') }); });
  await page.locator('a[href="/properties/units/U-0001"]').click();
  await page.locator('a[href="/properties/units/U-0002"]').click();
  await page.locator('#bh-sd-title', { hasText: 'SP 3' }).waitFor();
  release();
  await page.waitForTimeout(500);
  assert.match(await page.locator('#bh-sd-title').textContent(), /SP 3/);
  assert.doesNotMatch(await page.locator('.bh-sd-body').textContent(), /WE 1\b/);
  await page.context().close();
});

test('Auswahl sucht am Server und zeigt den aktuellen Wert', { skip }, async () => {
  const page = await visit('/units/U-0001?tab=related', 1440, 900);
  await page.locator('[data-block="Hausgeld"] button.pr-row').first().waitFor();
  await page.getByRole('button', { name: 'Ändern' }).first().click();
  const field = page.locator('.bh-modal [data-pick="building"]');
  assert.match(await field.locator('[data-current]').textContent(), /Musterstraße 3a/);
  const asked = page.waitForRequest((r) => r.url().includes('/api/records/building?q=Beispielweg'));
  await field.locator('input[type="search"]').fill('Beispielweg');
  await asked;
  await field.getByRole('button', { name: /Beispielweg/ }).waitFor();
  await page.context().close();
});

const VIEWS = [['einheiten', '/units'], ['gebaeude', '/buildings'], ['mietverhaeltnisse', '/agreements'], ['kautionen', '/deposits'], ['nebenkosten', '/statements'], ['vertraege', '/contracts'], ['konten', '/accounts'],
  ['einheit', '/units/U-0001'], ['einheit-verwandt', '/units/U-0001?tab=related'], ['kosten', '/units/U-0001?tab=costs'], ['abrechnung', `/statements/RA-0001/${new Date().getFullYear() - 1}`], ['verlauf', '/units/U-0001?tab=history'], ['gebaeude-detail', '/buildings/B-0001'], ['mietverhaeltnis', '/agreements/RA-0001'],
  ['kaution', '/deposits/KT-0001'], ['vertrag', '/contracts/SC-0001'], ['konto', '/accounts/BA-0001']];
const RECORD = /^\/(units|buildings|properties|agreements|deposits|contracts|accounts)\//;
const inDialog = (url) => url.startsWith('/statements/');
for (const [device, width, height] of [['desktop', 1440, 900], ['klein', 1280, 800], ['handy', 390, 844]]) {
  test(`kein Überlauf bei ${width} px`, { skip }, async () => {
    for (const [name, url] of VIEWS) {
      const page = await visit(url, width, height);
      await page.locator(inDialog(url) ? '.bh-rm .pr-calc' : RECORD.test(url) ? '.bh-sd-body .pr-box' : url === '/buildings' ? '.pr-grid' : '.bhdt tbody tr a').first().waitFor();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await overflow(page), [], `${name} ${width}`);
      await shot(page, `${device}-${name}`);
      if (name === 'abrechnung') { await page.locator('.pr-calc .pr-result').scrollIntoViewIfNeeded(); await shot(page, `${device}-vorschau`); }
      await page.context().close();
    }
    assert.deepEqual(errors, []);
  });
}
