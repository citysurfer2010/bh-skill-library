'use strict';
/** Browser: WEG account at unit and WEG, proposal from the bookings, the guided change of management, „vertreten durch“. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, iban, errors, visit, overflow, payments } = require('./browser-stubs');

let contract = null;
const fill = () => { if (!contract) contract = payments(me).contract; };
const plain = async (locator) => (await locator.textContent()).replace(/\u00a0/g, ' ');

test('Hausgeldvertrag zeigt Monatsbetrag, WEG-Konto und „vertreten durch“; in der Liste ebenso', { skip }, async () => {
  fill();
  const page = await visit(`/contracts/${contract}`, 1440, 900);
  await page.locator('.pr-key', { hasText: 'Monatlich' }).waitFor();
  assert.match(await plain(page.locator('.pr-key')), /Monatlich\s*333,00 €/);
  assert.match(await plain(page.locator('.bh-sd-body')), /vertreten durch\s*Beispiel Hausverwaltung/);
  assert.match(await plain(page.locator('.bh-sd-body')), /DE75 5121 0800 1245 1261 99/);
  await page.goto(page.url().replace(/\/contracts\/.*/, '/contracts'));
  const row = page.locator('.bhdt tbody tr', { hasText: 'Hausgeld' });
  await row.waitFor();
  assert.match(await plain(row), /333,00 €/);
  await page.context().close();
});

test('WEG-Konto an Wohnung und WEG; Vorschlag aus Buchungen', { skip }, async () => {
  fill();
  data.bookings.push({ account: iban.rent, booked_on: '2026-12-03', amount_cents: -33300, iban: iban.gym, counterparty: 'WEG Musterstraße 3a', text: 'Hausgeld 12/2026' });
  const page = await visit('/units/U-0001', 390, 844);
  const box = page.locator('[data-weg]');
  await box.getByText('DE75 5121 0800 1245 1261 99').waitFor();
  await box.getByText('Vorschlag aus den Buchungen').waitFor();
  assert.match(await plain(box), /DE02 1005 0000 0054 5404 02/);
  const proposal = box.locator('.pr-suggest');
  assert.match(await plain(proposal), /Neue IBAN seit 03\.12\.2026\. Erst die Verwaltung unter bekannter Nummer anrufen\./);
  assert.doesNotMatch(await plain(box), /Bankverbindung geändert/, 'said once, at the new IBAN');
  assert.deepEqual(await overflow(page), []);
  await proposal.getByRole('button', { name: 'Angerufen, neue IBAN übernehmen' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('input[name="by"]').fill('Frau Beispiel');
  await dialog.getByRole('button', { name: 'Angerufen, neue IBAN übernehmen' }).click();
  await dialog.waitFor({ state: 'detached' });
  await box.getByText('DE02 1005 0000 0054 5404 02').first().waitFor();
  const taken = require('../lib/records').list('bank_account', { kind: 'weg' }).items.find((a) => a.iban.replace(/ /g, '').startsWith('DE021005'));
  assert.deepEqual([taken.phone_confirmed_on, taken.phone_confirmed_by], [require('../lib/dates').today(), 'Frau Beispiel']);
  await page.goto(page.url().replace(/\/units\/.*/, '/properties/P-0001'));
  // the account taken over above and the one it replaced, which stays as history
  const accounts = page.locator('[data-block="WEG-Konten"]').getByRole('link', { name: /Hausgeld WEG Musterstraße/ });
  await accounts.nth(1).waitFor();
  assert.deepEqual((await accounts.allTextContents()).map((t) => [/DE\d\d \d{4}/.exec(t)[0], /Beendet|Gültig/.exec(t)[0]]).sort(), [['DE02 1005', 'Gültig'], ['DE75 5121', 'Beendet']]);
  await page.context().close();
});

test('Verwaltungswechsel: Vorschau, was endet und beginnt, dann ausführen', { skip }, async () => {
  fill();
  const page = await visit('/properties/P-0001', 1440, 900);
  await page.getByRole('button', { name: 'Verwaltungswechsel' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('input[name="from"]').fill('01.01.2027');
  await dialog.locator('[data-pick="manager_ref"] input').fill('Neue');
  await dialog.getByRole('button', { name: /Neue Beispielverwaltung/ }).click();
  await dialog.locator('input[name="iban"]').fill('DE02 1001 0010 0006 8201 01');
  await dialog.locator('[type="submit"]').click();
  await dialog.getByText('Das endet').waitFor();
  const text = await plain(dialog);
  assert.match(text, /Das endet am 31\.12\.2026.*Beispiel Hausverwaltung.*Hausgeld WEG Musterstraße 3a/s);
  assert.match(text, /Das beginnt am 01\.01\.2027.*Neue Beispielverwaltung.*DE02 1001 0010 0006 8201 01/s);
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.pr-key', { hasText: 'Beispiel Hausverwaltung' }).waitFor();
  const accounts = require('../lib/records').list('bank_account', { kind: 'weg' }).items;
  assert.equal(accounts.length, 3);
  const ended = (start) => accounts.find((a) => a.iban.replace(/ /g, '').startsWith(start)).valid_to;
  assert.deepEqual([ended('DE755121'), ended('DE021005')], ['2026-12-02', '2026-12-31']);
  assert.deepEqual(errors, []);
  await page.context().close();
});
