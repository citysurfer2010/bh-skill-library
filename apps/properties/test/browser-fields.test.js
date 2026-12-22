'use strict';
/** Browser: dialogs and record pages follow the schema (account, house money, links, notices, settlement, meters, views). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, errors, visit, overflow, payments, last } = require('./browser-stubs');

let filled = false;
const fill = () => { if (!filled) { require('./seed').more(me); payments(me); filled = true; } };
const plain = async (locator) => (await locator.textContent()).replace(/\u00a0/g, ' ');
const title = (page, text) => page.locator('#bh-sd-title', { hasText: text }).waitFor();

test('Kontodialog: „WEG“ und „Zweck“ nur beim WEG-Konto; „Gültig ab“ ist Pflicht', { skip }, async () => {
  fill();
  const page = await visit('/accounts', 1440, 900);
  await page.getByRole('button', { name: 'Neues Konto' }).click();
  const dialog = page.locator('.bh-modal');
  const weg = dialog.locator('[data-field="weg_property"], [data-field="weg_purpose"]');
  await dialog.locator('[data-field="kind"]').waitFor();
  assert.deepEqual(await weg.evaluateAll((els) => els.map((e) => e.checkVisibility())), [false, false]);
  await dialog.locator('[data-pick="kind"] button').click();
  await page.getByRole('option', { name: 'WEG-Konto' }).click();
  assert.deepEqual(await weg.evaluateAll((els) => els.map((e) => e.checkVisibility())), [true, true]);
  assert.equal(await dialog.locator('input[name="valid_from"]').getAttribute('required'), '');
  assert.equal(await dialog.locator('input[name="valid_to"]').getAttribute('required'), null);
  await page.context().close();
});

test('Hausgeld: Stand, Beschlussdatum, Protokoll; keine berechneten Felder; der Vertrag ohne Beträge', { skip }, async () => {
  fill();
  const page = await visit('/units/U-0001?tab=related', 1440, 900);
  await page.locator('[data-block="Hausgeld"]').getByRole('button', { name: 'Neu' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('[data-field="status"]').waitFor();
  assert.deepEqual(await dialog.locator('[data-field="resolved_on"], [data-field="document_ref"]').count(), 2);
  assert.equal(await dialog.locator('[data-field="contract"]').count(), 0);
  await page.keyboard.press('Escape');
  const contract = require('../lib/records').list('contract', { q: 'Hausgeld' }).items.find((c) => c.subtype === 'house_money').number;
  await page.goto(page.url().replace(/\/units\/.*/, `/contracts/${contract}`));
  await page.getByRole('button', { name: 'Ändern' }).first().click();
  await dialog.locator('[data-field="pay_account"]').waitFor();
  assert.deepEqual(await dialog.locator('[data-field="cost_cents"], [data-field="interval"], [data-field="payee_account"]').evaluateAll((els) => els.filter((e) => e.checkVisibility()).length), 0);
  await page.context().close();
});

test('Vorschau kennt Ablesewerte für Warm- und Kaltwasser', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${new Date().getFullYear() - 1}`, 1440, 900);
  await page.locator('input[name="hot"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('input[name="cold_water"]').count(), 1);
  await page.context().close();
});

test('Grundbuch in drei Feldern, Verweise am Gebäude, Angaben zur Abrechnung am Mietverhältnis, Hinweis am WEG-Konto', { skip }, async () => {
  fill();
  const r = require('../lib/records');
  const u = r.get('unit', 'U-0001');
  r.update('unit', u.number, { land_register_court: 'Amtsgericht Beispiel', land_register_district: 'Beispielstadt', land_register_sheet: '4711', version: u.version }, me);
  r.create('link', { building: 'B-0001', kind: 'drive_file', ref: 'https://beispiel.de/ordner', label: 'Objektordner' }, me);
  const page = await visit('/units/U-0001', 1440, 900);
  await page.locator('.bh-sd-body', { hasText: 'Amtsgericht Beispiel' }).waitFor();
  assert.match(await plain(page.locator('.bh-sd-body')), /Grundbuch von\s*Beispielstadt.*Blatt\s*4711/s);
  await page.goto(page.url().replace(/\/units\/.*/, '/buildings/B-0001?tab=related'));
  await page.locator('[data-block="Verweise"] a[href="https://beispiel.de/ordner"]').waitFor();
  await page.goto(page.url().replace(/\/buildings\/.*/, '/agreements/RA-0001'));
  await page.locator('.bh-sd-body', { hasText: 'Vorauszahlung mit Abrechnung' }).waitFor();
  await page.context().close();
});

test('WEG-Konto: Hinweis nach Kontowechsel, „telefonisch bestätigt“ räumt ihn weg', { skip }, async () => {
  fill();
  const r = require('../lib/records');
  const old = r.list('bank_account', { kind: 'weg' }).items[0];
  r.update('bank_account', old.number, { valid_to: `${last}-12-31`, version: old.version }, me);
  const fresh = r.create('bank_account', { holder: 'WEG Musterstraße 3a', label: 'Hausgeld neu', iban: 'DE02100100100006820101', kind: 'weg', weg_property: 'P-0001', weg_purpose: 'house_money', valid_from: `${last + 1}-01-01` }, me).number;
  const page = await visit(`/accounts/${fresh}`, 390, 844);
  await page.getByText('Bankverbindung geändert, bitte telefonisch bestätigen.').waitFor();
  await page.getByRole('button', { name: 'Telefonisch bestätigt' }).click();
  await page.locator('.bh-modal [type="submit"]').click();
  await page.getByText('Bankverbindung geändert, bitte telefonisch bestätigen.').waitFor({ state: 'detached' });
  assert.deepEqual(await overflow(page), []);
  await page.context().close();
});

test('Kaution abrechnen und die Abrechnung stornieren', { skip }, async () => {
  fill();
  const page = await visit('/deposits/KT-0001', 1440, 900);
  const box = page.locator('[data-block="settlements"]');
  await box.getByRole('button', { name: 'Abrechnen' }).click();
  const dialog = page.locator('.bh-modal');
  assert.equal(await dialog.locator('[data-field="balance_cents"], [data-field="payout_cents"]').count(), 0);
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await box.getByText('Auszahlung').first().waitFor();
  await box.getByRole('button', { name: 'Storno' }).click();
  await dialog.locator('[type="submit"]').click();
  await dialog.getByRole('alert').first().waitFor();
  await dialog.locator('textarea[name="note"]').fill('Zu früh abgerechnet');
  await dialog.locator('[type="submit"]').click();
  await box.getByText('Storniert durch').waitFor();
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Zähler an der Einheit anlegen, ablesen und korrigieren', { skip }, async () => {
  fill();
  const page = await visit('/units/U-0001?tab=related', 1440, 900);
  await page.locator('[data-block="Zähler"]').getByRole('button', { name: 'Neu' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('[data-pick="kind"] button').click();
  await page.getByRole('option', { name: 'Kaltwasser' }).click();
  await dialog.locator('input[name="meter_no"]').fill('KW-100');
  await dialog.locator('[data-pick="measure_unit"] button').click();
  await page.getByRole('option', { name: 'm³' }).click();
  await dialog.locator('[type="submit"]').click();
  await page.locator('[data-block="Zähler"] a', { hasText: 'KW-100' }).click();
  await title(page, 'KW-100');
  await page.getByRole('button', { name: 'Ablesung erfassen' }).click();
  await dialog.locator('input[name="read_on"]').fill(`31.12.${last}`);
  await dialog.locator('input[name="value"]').fill('120,5');
  await dialog.locator('[data-pick="occasion"] button').click();
  await page.getByRole('option', { name: 'Stichtag' }).click();
  await dialog.locator('[data-pick="source"] button').click();
  await page.getByRole('option', { name: 'Selbst abgelesen' }).click();
  await dialog.locator('[type="submit"]').click();
  await page.locator('[data-block="readings"]', { hasText: '120,5' }).waitFor();
  await page.locator('[data-block="readings"]').getByRole('button', { name: 'Korrigieren' }).click();
  await dialog.locator('input[name="value"]').fill('121,5');
  await dialog.locator('input[name="cancel_reason"]').fill('Zahlendreher');
  await dialog.locator('[type="submit"]').click();
  await page.locator('[data-block="readings"]', { hasText: '121,5' }).waitFor();
  assert.deepEqual(await overflow(page), []);
  await page.context().close();
});

test('Ansichten „WEG-Konten“, „Beendet“ und „Wartung unbekannt“', { skip }, async () => {
  fill();
  const r = require('../lib/records');
  r.create('contract', { building: 'B-0001', type: 'smoke_detector', title: 'Rauchwarnmelder', start_on: `${last}-01-01` }, me);
  const page = await visit('/accounts?view=weg', 1440, 900);
  await page.locator('.bhdt tbody tr a').first().waitFor();
  assert.match(await plain(page.locator('.bhdt')), /Gültig|Beendet/);
  await page.goto(page.url().replace('view=weg', 'view=ended'));
  await page.locator('.bhdt tbody tr a').first().waitFor();
  assert.match(await plain(page.locator('.bhdt')), /Beendet/);
  await page.goto(page.url().replace(/\/accounts.*/, '/contracts?view=check_unknown'));
  await page.locator('.bhdt tbody tr', { hasText: 'Rauchwarnmelder' }).getByText('Unbekannt').last().waitFor();
  await page.context().close();
});
