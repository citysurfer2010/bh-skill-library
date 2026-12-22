'use strict';
/** Browser: proposals for repair costs in the preview, their own section after the result, „Nur Reparaturen“ and the list. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, errors, visit, overflow, repairs, last } = require('./browser-stubs');

let filled = false;
const fill = () => { if (!filled) repairs(me); filled = true; };
const plain = async (locator) => (await locator.textContent()).replace(/\u00a0/g, ' ');

test('Vorschläge mit Hinweis, mehrere übernehmen; eigener Abschnitt nach den Nebenkosten', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  const box = page.locator('[data-repairs]');
  await box.locator('[data-proposal]').nth(1).waitFor();
  assert.match(await plain(box), /Klar abrechenbar/);
  assert.match(await plain(box), /Mit Risiko.*Über der Einzelgrenze von 100,00 €/s);
  const [take, refuse] = ['Übernehmen', 'Ablehnen'].map((name) => box.getByRole('button', { name }));
  assert.deepEqual([await take.isDisabled(), await refuse.isDisabled()], [true, true], 'nothing ticked yet');
  await box.getByRole('checkbox', { name: /Armatur/ }).check();
  assert.equal(await take.isDisabled(), false);
  await box.getByRole('checkbox', { name: /Armatur/ }).uncheck();
  assert.equal(await take.isDisabled(), true);
  const [a, b] = [await take.boundingBox(), await refuse.boundingBox()];
  assert.equal(Math.round(b.x - a.x - a.width), 12, 'room between the buttons');
  await box.getByRole('checkbox', { name: /Armatur/ }).check();
  await box.getByRole('checkbox', { name: /Rollladengurt/ }).check();
  await box.getByRole('button', { name: 'Übernehmen' }).click();
  await box.locator('.pr-badge', { hasText: 'Übernommen' }).nth(1).waitFor();
  await page.locator('.pr-calc', { hasText: 'Gesamtbetrag' }).waitFor();
  const calc = await page.locator('.pr-calc li').allTextContents();
  const at = (re) => calc.findIndex((t) => re.test(t));
  assert.ok(at(/Umlagefähige Kosten/) >= 0 && at(/^Reparatur vom/) > at(/Nachzahlung|Guthaben|Ausgeglichen/), `${calc.join(' | ')}`);
  assert.ok(at(/Reparaturkosten \(keine Betriebskosten/) < at(/^Reparatur vom/), 'Überschrift vor den Zeilen');
  assert.ok(at(/Gesamtbetrag/) > at(/^Reparatur vom/));
  await box.getByRole('checkbox', { name: /Rollladengurt/ }).check();
  await box.getByRole('button', { name: 'Ablehnen' }).click();
  await box.locator('.pr-badge', { hasText: 'Abgelehnt' }).waitFor();
  await page.locator('[data-inputs] > summary').click();
  await page.getByRole('checkbox', { name: 'Nur Reparaturen' }).check();
  await page.locator('.pr-calc', { hasText: 'Umlagefähige Kosten' }).waitFor({ state: 'detached' });
  assert.match(await plain(page.locator('.pr-calc')), /Reparatur vom 10\.03\.\d{4}.*89,00 €/s);
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('ist BH Vorgänge weg, steht es da, nie „keine Reparaturen“', { skip }, async () => {
  fill();
  data.down = true;
  const page = await visit(`/statements/RA-0001/${last}`, 390, 844);
  await page.locator('[data-repairs]').getByText('Reparaturen konnten nicht geprüft werden').waitFor();
  await page.goto(page.url().replace(/\/statements\/.*/, '/repairs'));
  await page.getByText('Reparaturen konnten nicht geprüft werden').first().waitFor();
  data.down = false;
  await page.context().close();
});

test('Liste „Reparaturen“ mit Ansichten und Jahr', { skip }, async () => {
  fill();
  const page = await visit(`/repairs?year=${last}`, 1440, 900);
  await page.locator('.bhdt tbody tr a').first().waitFor();
  assert.match(await plain(page.locator('.bhdt')), /Armatur in der Küche/);
  assert.deepEqual(await page.locator('.bhlp-chip').evaluateAll((els) => els.map((e) => e.textContent.replace(/ \d+$/, ''))), ['Alle', 'Abrechenbar', 'Zahlung offen', 'Klausel prüfen', 'Abgerechnet', 'Trägt Vermieter']);
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    const small = await visit(`/repairs?year=${last}`, width, height);
    await small.locator('.bhdt tbody tr a').first().waitFor();
    assert.deepEqual(await overflow(small), [], `${width}`);
    await small.context().close();
  }
  await page.context().close();
});
