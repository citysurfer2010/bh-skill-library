'use strict';
/** Browser: list views with their address, the way from record to record and back, booking on a deposit. Needs Playwright. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, errors, visit, overflow } = require('./browser-app');

let filled = false;
const fill = () => { if (!filled) require('./seed').more(me); filled = true; };
const title = (page, text) => page.locator('#bh-sd-title', { hasText: text }).waitFor();

test('Ansicht und Suche stehen in der Adresse und bleiben beim Zurückgehen', { skip }, async () => {
  fill();
  const page = await visit('/agreements', 1440, 900);
  await page.getByRole('button', { name: /^Beendet 1$/ }).click();
  await page.locator('.bhlp-search input').fill('Paula');
  await page.waitForURL(/\/agreements\?view=ended&q=Paula/);
  await page.locator('.bhdt tbody tr a').filter({ hasText: 'Paula' }).click();
  await title(page, 'Paula');
  await page.goBack();
  await page.waitForURL(/\/agreements\?view=ended&q=Paula/);
  assert.equal(await page.locator('.bhlp-search input').inputValue(), 'Paula');
  assert.equal(await page.locator('.bhlp-chip.is-active').textContent(), 'Beendet 1');
  await page.locator('.bhlp-search input').fill('gibt es nicht');
  await page.getByText('Keine Treffer für „gibt es nicht“').waitFor();
  await page.context().close();
});

test('von der Kaution zum Mietverhältnis, zur Wohnung, zum Gebäude; am Handy führt „Zurück“ den Weg zurück', { skip }, async () => {
  fill();
  const page = await visit('/deposits', 390, 844);
  await page.locator('a[href="/properties/deposits/KT-0001"]').click();
  await title(page, 'KT-0001');
  await page.locator('.pr-trail a[href="/properties/agreements/RA-0001"]').click();
  await title(page, 'Erika Mustermann');
  await page.locator('.pr-trail a[href="/properties/units/U-0001"]').click();
  await title(page, 'WE 1');
  await page.locator('.pr-trail a[href="/properties/buildings/B-0001"]').click();
  await title(page, 'Musterstraße 3a');
  await page.locator('.bh-sd-back').click();
  await page.waitForURL(/\/units\/U-0001/);
  await page.locator('.bh-sd-back').click();
  await page.waitForURL(/\/agreements\/RA-0001/);
  assert.deepEqual(await overflow(page), []);
  await page.context().close();
});

test('am Konto stehen alle Kautionen darauf mit Summe', { skip }, async () => {
  fill();
  const page = await visit('/accounts/BA-0002?tab=related', 1280, 800);
  await page.locator('[data-block="deposit-sum"]').waitFor();
  assert.equal(await page.locator('.bh-sd-body a[href="/properties/deposits/KT-0001"]').count(), 1);
  assert.match(await page.locator('[data-block="deposit-sum"]').textContent(), /3\.612,50\s€/);
  await page.context().close();
});

test('Reiter stehen in einer Zeile, auch am Handy', { skip }, async () => {
  fill();
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    const page = await visit('/agreements/RA-0001', width, height);
    await page.locator('[role="tab"]').first().waitFor();
    const tops = await page.locator('[role="tab"]').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().top)))]);
    assert.equal(tops.length, 1, `${width}`);
    assert.deepEqual(await page.locator('[role="tab"]').allTextContents(), ['Details', 'Verwandt', 'Nebenkosten', 'Verlauf']);
    await page.context().close();
  }
});

test('Einzahlung bucht mit vorbelegtem Konto; Fehler stehen am Feld; Storno fragt nach', { skip }, async () => {
  fill();
  const page = await visit('/deposits/KT-0001', 1440, 900);
  await page.getByRole('button', { name: 'Rückzahlung' }).click();
  const dialog = page.locator('.bh-modal');
  assert.match(await dialog.locator('[data-field="from_account"]').textContent(), /Kautionskonto/);
  assert.equal(await dialog.locator('input[name="booked_on"]').inputValue().then((v) => /^\d{2}\.\d{2}\.\d{4}$/.test(v)), true);
  assert.equal(await dialog.locator('[data-field="claim"], [data-field="to_account"]').count(), 0);
  await dialog.locator('input[name="amount_cents"]').fill('99.999,00');
  await dialog.locator('[type="submit"]').click();
  await dialog.locator('[data-field="amount_cents"] [role="alert"]').waitFor();
  await dialog.locator('input[name="amount_cents"]').fill('10,00');
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  const last = page.locator('.pr-ledger li', { hasText: 'Rückzahlung' });
  await last.getByRole('button', { name: 'Storno' }).click();
  assert.match(await dialog.textContent(), /Gegenbuchung/);
  await dialog.locator('[type="submit"]').click();
  await page.locator('.pr-ledger li', { hasText: 'Storniert durch' }).waitFor();
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Aufzufüllen steht im Kopf; die Bürgschaft wird ohne Konto in Anspruch genommen', { skip }, async () => {
  fill();
  const r = require('../lib/records');
  const today = require('../lib/dates').today();
  const account = r.get('deposit', 'KT-0001').bank_account;
  r.create('deposit_movement', { deposit: 'KT-0001', kind: 'refund', amount_cents: 210000, booked_on: today, from_account: account }, me);
  r.create('deposit_movement', { deposit: 'KT-0003', kind: 'guarantee_in', amount_cents: 183000, booked_on: today }, me);
  r.create('deposit_claim', { deposit: 'KT-0003', reason: 'damage', amount_cents: 30000, status: 'determined', basis: 'Schaden an der Tür' }, me);
  const page = await visit('/deposits/KT-0001', 1440, 900);
  await page.locator('.bh-sd-panel .pr-facts.pr-key dt', { hasText: 'Aufzufüllen' }).waitFor();
  await page.goto(page.url().replace('KT-0001', 'KT-0003'));
  await page.getByRole('button', { name: 'In Anspruch genommen' }).click();
  const dialog = page.locator('.bh-modal');
  assert.equal(await dialog.locator('[data-field="from_account"], [data-field="to_account"]').count(), 0);
  assert.equal(await dialog.locator('input[name="amount_cents"]').inputValue(), '300,00');
  await dialog.locator('[type="submit"]').click();
  await page.locator('.pr-ledger li', { hasText: 'Bürgschaft in Anspruch genommen' }).filter({ hasText: '1.530,00' }).waitFor();
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('beendetes Mietverhältnis: die offene Auszahlung steht oben an der Kaution', { skip }, async () => {
  fill();
  const open = require('../lib/records').list('deposit', {}).items.map((d) => require('../lib/records').get('deposit', d.number))
    .find((d) => d.kind === 'cash' && d.payable_cents > 0 && require('../lib/records').get('agreement', d.agreement).end_on < require('../lib/dates').today());
  const page = await visit(`/deposits/${open.number}`, 390, 844);
  const top = page.locator('[data-block="payout"]');
  await top.waitFor();
  assert.match(await top.textContent(), /^Auszahlung offen: 1\.500,00/);
  assert.ok(await top.evaluate((el) => !!(el.compareDocumentPosition(document.querySelector('[data-block="movements"]')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'above the movements');
  assert.deepEqual(await overflow(page), []);
  await page.context().close();
});
