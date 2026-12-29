'use strict';
/** Browser: „Kündigung erfassen“ and taking it back, desktop and phone. Needs Playwright; the other apps are stand-ins. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { skip, errors, visit, shot, overflow } = require('./browser-app');
const { fake, start } = require('./notice-fakes');

let stop;
after(() => stop?.());

test('Dialog mit eigener Adresse, speichern, anzeigen, zurücknehmen', { skip }, async () => {
  stop = await start();
  const r = require('../lib/records');
  const me = { email: 'erika@beispiel.de' };
  r.update('unit', 'U-0001', { finance_unit_key: 'k-1', version: r.get('unit', 'U-0001').version }, me);
  fake.documents.push({ number: 'D000001', title: 'Kündigung Erika Mustermann', sender_name: 'Erika Mustermann', doc_type: 'termination', doc_date: '2026-12-02', received_at: '2026-12-04T09:00:00Z', channel: 'mail', link: 'unit:k-1' });
  for (const [w, h] of [[1440, 900], [1280, 800], [390, 844], [844, 390]]) {
    const page = await visit('/agreements/RA-0001', w, h);
    await page.getByRole('link', { name: 'Kündigung erfassen' }).click();
    const dialog = page.locator('dialog[open]').last();
    await dialog.locator('[name="end_on"]').waitFor();
    assert.match(page.url(), /\/agreements\/RA-0001\?modal=notice$/);
    assert.equal(await dialog.locator('[name="end_on"]').inputValue(), '31.03.2027');
    await dialog.locator('[name="end_on"]').fill('28.02.2027');
    await dialog.locator('[name="end_on"]').blur();
    await dialog.getByText('vor der gesetzlichen Frist').waitFor();
    await dialog.locator('[name="end_on"]').fill('31.03.2027');
    await dialog.locator('[name="end_on"]').blur();
    await dialog.getByText('vor der gesetzlichen Frist').waitFor({ state: 'detached' });
    await shot(page, `notice-form-${w}`);
    if (w < 900) { await dialog.evaluate((d) => { d.scrollTop = d.scrollHeight; }); await shot(page, `notice-form-end-${w}`); }
    assert.equal(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth), true);
    await dialog.getByRole('button', { name: 'Kündigung speichern' }).click();
    await page.getByText('Kündigung gespeichert').waitFor();
    assert.equal(await dialog.evaluate((d) => d.scrollTop), 0, 'starts with its title');
    await shot(page, `notice-saved-${w}`);
    await page.getByText('Entwurf liegt bereit, noch nicht gesendet').waitFor();
    assert.match(await dialog.getByRole('link', { name: /Bestätigung/ }).getAttribute('href'), /^\/cases\/c\/V\d{6}$/);
    assert.equal(await dialog.locator('.bh-modal-actions button').count(), 1);
    await page.getByRole('button', { name: 'Fertig' }).click();
    await page.getByRole('heading', { name: 'Gekündigt zum 31.03.2027' }).waitFor();
    await page.waitForURL(/\/agreements\/RA-0001$/);
    await page.getByRole('link', { name: 'Wohnungsabnahme' }).waitFor();
    await shot(page, `notice-page-${w}`);
    assert.deepEqual(await overflow(page), []);
    await page.getByRole('link', { name: 'Kündigung zurücknehmen' }).click();
    await dialog.getByText(/Das Ende wird geleert|frühere Befristung/).waitFor();
    await dialog.locator('[name="reason"]').fill('Mieter bleibt');
    await shot(page, `notice-withdraw-${w}`);
    await dialog.getByRole('button', { name: 'Zurücknehmen' }).click();
    await dialog.getByText('Gmail-Entwurf').first().waitFor();
    await dialog.getByRole('button', { name: 'Fertig' }).click();
    await page.getByRole('link', { name: 'Kündigung erfassen' }).waitFor();
    // the address alone opens the dialog; closing it stays at the tenancy
    const direct = await visit('/agreements/RA-0001?modal=notice', w, h);
    await direct.locator('dialog[open] [name="end_on"]').waitFor();
    await direct.getByRole('button', { name: 'Abbrechen' }).click();
    await direct.waitForURL(/\/agreements\/RA-0001$/);
    await direct.context().close();
    await page.context().close();
  }
  assert.deepEqual(errors, []);
});

/** Opens the dialog of the seeded tenancy and waits for its fields. */
async function formAt(w, h) {
  const page = await visit('/agreements/RA-0001?modal=notice', w, h);
  const dialog = page.locator('dialog[open]').last();
  await dialog.locator('[name="end_on"]').waitFor();
  return { page, dialog };
}

test('S2: ändert die Neuberechnung das Ende, bleibt der Dialog offen', { skip }, async () => {
  const { page, dialog } = await formAt(1440, 900);
  // the recalculation is still under way when saving is clicked
  await page.route(/\/notice\?/, async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fallback(); });
  await dialog.locator('[name="received_on"]').fill('10.03.2027');
  await dialog.getByRole('button', { name: 'Kündigung speichern' }).click();
  await dialog.getByText('Das Ende hat sich geändert').waitFor();
  assert.equal(await dialog.locator('[name="end_on"]').inputValue(), '30.06.2027');
  await page.context().close();
});

test('Vermieterkündigung ohne Sprachfeld; Teilfehler zeigt, was fehlt, und lässt sich wiederholen', { skip }, async () => {
  const { page, dialog } = await formAt(390, 844);
  await dialog.locator('[data-select="terminated_by"] button').click();
  await page.getByRole('option', { name: 'Vermieter' }).click();
  await dialog.locator('[data-field="language"]').waitFor({ state: 'hidden' });
  for (const c of fake.cases) c.phase = 'done'; // nothing to use again: the three cases are created
  fake.fail = '"type":"handover"';
  await dialog.getByRole('button', { name: 'Kündigung speichern' }).click();
  await page.getByText('Teilweise gespeichert').waitFor();
  await page.getByText('Wohnungsabnahme: Nicht angelegt').waitFor();
  assert.equal(await dialog.evaluate((d) => d.scrollTop), 0);
  await shot(page, 'notice-partial-390');
  fake.fail = '';
  await page.getByRole('button', { name: 'Fehlende Schritte wiederholen' }).click();
  await page.getByText('Kündigung gespeichert').waitFor();
  await page.getByText('Zustellung: Offen').waitFor();
  await shot(page, 'notice-landlord-390');
  assert.deepEqual(errors, []);
  await page.context().close();
});
