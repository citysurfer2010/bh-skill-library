'use strict';
/** Browser: „Laufende Zahlungen“: adjust a standing order, confirm the change at the bank, create an order, take over a proposal. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, errors, visit, overflow, payments } = require('./browser-stubs');

let filled = false;
const fill = () => { if (!filled) payments(me); filled = true; };
const plain = async (locator) => (await locator.textContent()).replace(/\u00a0/g, ' ');

test('Anpassen steht groß da, mit Von-Konto und Empfängerkonto; „In der Bank geändert“ erledigt es', { skip }, async () => {
  fill();
  const page = await visit('/payments', 1440, 900);
  const row = page.locator('[data-payment]', { hasText: 'Dauerauftrag anpassen' });
  await row.waitFor();
  assert.match(await plain(row.locator('.pr-todo')), /Dauerauftrag anpassen: von 300,00 € auf 333,00 € ab \d\d\.\d\d\.\d{4}/);
  assert.match(await plain(row), /Von Konto\s*Mietkonto\s*DE89 3704 0044 0532 0130 00/);
  assert.match(await plain(row), /An\s*Hausgeld WEG Musterstraße 3a\s*DE75 5121 0800 1245 1261 99/);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await row.getByRole('button', { name: 'IBAN kopieren' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'DE75512108001245126199');
  assert.equal(await page.locator('.bhlp-chip', { hasText: 'Anpassen' }).textContent(), 'Anpassen 1');
  await row.getByRole('button', { name: 'In der Bank geändert' }).click();
  const dialog = page.locator('.bh-modal');
  assert.equal(await dialog.locator('input[name="amount_cents"]').inputValue(), '333,00');
  assert.match(await dialog.locator('input[name="changed_on"]').inputValue(), /^\d\d\.\d\d\.\d{4}$/);
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.bhlp-chip', { hasText: 'Anpassen 0' }).waitFor();
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Dauerauftrag anlegen und Vorschlag aus den Buchungen übernehmen', { skip }, async () => {
  fill();
  const page = await visit('/payments?view=no_order', 1440, 900);
  const tax = page.locator('[data-payment]', { hasText: 'Grundsteuer' });
  await tax.getByRole('button', { name: 'Dauerauftrag anlegen' }).click();
  const dialog = page.locator('.bh-modal');
  assert.equal(await dialog.locator('input[name="amount_cents"]').inputValue(), '20,30');
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await tax.waitFor({ state: 'detached' });
  await page.getByText('Lade').waitFor({ state: 'detached' });
  await page.locator('.bhlp-chip', { hasText: 'Alle' }).click();
  const proposal = page.locator('[data-proposal]', { hasText: 'Beispiel Reinigung' });
  assert.match(await plain(proposal), /45,00 € monatlich/);
  assert.match(await plain(proposal), /Von Konto\s*Mietkonto/);
  await proposal.getByRole('button', { name: 'Übernehmen' }).click();
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await proposal.waitFor({ state: 'detached' });
  const r = require('../lib/records');
  assert.equal(r.list('standing_order', { q: 'DA-' }).items.some((o) => o.amount_cents === 4500), true);
  await page.context().close();
});

test('am Handy, quer und hoch: kein Überlauf, Knöpfe mindestens 44 px', { skip }, async () => {
  fill();
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    const page = await visit('/payments', width, height);
    await page.locator('[data-payment]').first().waitFor();
    assert.deepEqual(await overflow(page), [], `${width}`);
    if (width < 500) {
      for (const box of await page.locator('[data-payment] .bh-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) assert.ok(box >= 44, `${box}`);
    }
    await page.context().close();
  }
});
