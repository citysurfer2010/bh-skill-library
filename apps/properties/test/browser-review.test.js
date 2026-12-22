'use strict';
/**
 * Browser: release, correction, part year, the dialog of a new agreement, accounts, archive and matching. Needs Playwright.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./browser-stubs'); // contacts with an address: "Freigeben" releases the letter too
const { skip, me, errors, visit, shot, overflow, more, step, goto, base } = require('./browser-app');

/** The draft of last year for the seeded flat; its cost statement is complete from here on. */
const lastYear = new Date().getFullYear() - 1;
function completeCosts() {
  const r = require('../lib/records');
  const s = r.list('cost_statement', { unit: 'U-0001' }).items[0];
  if (s.status !== 'complete') r.update('cost_statement', s.number, { status: 'complete', version: s.version }, me);
}

test('Freigabe: gesperrt bei „Teilweise“, veralteter Entwurf, Hinweise und Soll im Schritt, danach Korrektur', { skip }, async () => {
  const page = await visit(`/statements/RA-0001/${lastYear}`, 1440, 900);
  const refresh = () => page.evaluate(() => PropStatementModal.refresh());
  const save = step(page, 'Als Entwurf speichern');
  const release = step(page, 'Freigeben');
  await save.click();
  await page.getByText('Freigabe gesperrt: Wohnung WE 1: Die Hausgeldabrechnung ist noch nicht vollständig.').waitFor();
  await step(page, 'Weiter zu Anlagen').waitFor(); // saved
  const approve = page.locator('[data-step="approve"]');
  assert.equal(await approve.isDisabled(), true);
  assert.match(await approve.getAttribute('title'), /Freigabe gesperrt/);
  completeCosts();
  await refresh();
  await page.getByText('Freigabe gesperrt: Wohnung WE 1').waitFor({ state: 'detached' });
  const r = require('../lib/records');
  const item = r.list('cost_item', { q: 'Wasser' }).items[0];
  r.update('cost_item', item.number, { amount_cents: item.amount_cents + 1000, version: item.version }, me);
  await refresh();
  await page.getByText('Entwurf veraltet, bitte neu speichern').waitFor();
  assert.equal(await release.count(), 0, 'a stale draft cannot be released: the one main button saves it anew');
  await save.click();
  await page.getByText('Entwurf veraltet, bitte neu speichern').waitFor({ state: 'detached' });
  await goto(page, 'approve');
  const pane = page.locator('[data-pane="approve"]');
  await pane.getByText('Die Vorauszahlungen werden nach Soll abgerechnet').waitFor();
  assert.equal(await pane.locator('input:not([type="hidden"])').count(), 0, 'what only informs is a hint, nothing to tick');
  assert.match(await pane.textContent(), /Guthaben des Mieters \d[\d.]*,\d\d\s€/);
  assert.doesNotMatch(await pane.textContent(), /-\d[\d.]*,\d\d\s€/);
  await shot(page, 'desktop-freigabe');
  await release.click();
  await step(page, 'Jetzt verschicken').waitFor();
  await goto(page, 'check');
  await page.getByText(/^Freigegeben: NK-\d+, Fassung 1/).waitFor();
  await more(page, 'Korrektur erstellen');
  await page.getByText(/^Korrektur zu NK-\d+/).waitFor();
  await save.click();
  await page.getByText(/Fassung 1: NK-/).waitFor();
  assert.equal(require('../lib/utility').preview('RA-0001', { year: lastYear }).statement.revision, 2);
  // the valid version stays in sight while the correction is a draft, and the draft can be thrown away
  await page.getByRole('link', { name: /^Gültige Fassung NK-\d+ ansehen/ }).click();
  await page.getByText(/^Freigegeben: NK-\d+, Fassung 1/).waitFor();
  await page.getByRole('link', { name: 'Zurück zum Entwurf' }).click();
  await page.getByText(/^Korrektur zu NK-\d+/).waitFor();
  await more(page, 'Entwurf verwerfen');
  await page.locator('.bh-modal [type="submit"]').click();
  await page.locator('.pr-nk-steps [data-step="approve"].is-done, .pr-nk-steps li.is-done [data-step="approve"]').waitFor({ state: 'attached' });
  await goto(page, 'check');
  await page.getByText(/^Freigegeben: NK-\d+, Fassung 1/).waitFor();
  await more(page, 'Stornieren');
  await page.locator('.bh-modal textarea[name="reason"]').fill('Falscher Zeitraum');
  await shot(page, 'desktop-storno-dialog');
  await page.locator('.bh-modal [type="submit"]').click();
  await page.getByText('Storniert: Falscher Zeitraum').waitFor();
  await page.getByRole('button', { name: 'Neue Abrechnung erstellen' }).waitFor();
  assert.deepEqual(await overflow(page), []);
  await shot(page, 'desktop-storniert');
  for (const [device, width, height] of [['klein', 1280, 800], ['handy', 390, 844]]) {
    const small = await visit(`/statements/RA-0001/${lastYear}`, width, height);
    await small.getByText('Storniert: Falscher Zeitraum').scrollIntoViewIfNeeded();
    assert.deepEqual(await overflow(small), []);
    await shot(small, `${device}-storniert`);
    await small.context().close();
  }
  await page.context().close();
});

test('Teiljahr: Methode wählen, Gradtage im Rechenweg', { skip }, async () => {
  const r = require('../lib/records');
  const flat = r.create('unit', { building: 'B-0001', unit_no: 'WE 4', kind: 'flat' }, me).number;
  const part = r.create('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: `${lastYear}-01-01`, end_on: `${lastYear}-03-31`, children: { agreement_unit: [{ unit: flat }], term: [{ kind: 'heating_advance', amount_cents: 9000, valid_from: `${lastYear}-01-01` }] } }, me).number;
  r.create('cost_statement', { unit: flat, period_from: `${lastYear}-01-01`, period_to: `${lastYear}-12-31`, source: 'meter', status: 'complete', children: { cost_item: [{ cost_type: 'heating', amount_cents: 100000 }] } }, me);
  for (const [device, width, height] of [['desktop', 1440, 900], ['handy', 390, 844]]) {
    const page = await visit(`/statements/${part}/${lastYear}`, width, height);
    await page.locator('dialog.bh-rm').getByText(/Methode für die Heizkosten wählen/).waitFor();
    await page.locator('[data-method-pick] button').click();
    await page.getByRole('option', { name: /Gradtage/ }).click();
    await page.locator('dialog.bh-rm').getByText(/Gradtagsanteile/).first().waitFor();
    await page.locator('[data-method]').scrollIntoViewIfNeeded();
    assert.deepEqual(await overflow(page), []);
    await shot(page, `${device}-teiljahr`);
    await page.context().close();
  }
});

test('Dialog Mietverhältnis: Mieter, Einheit, Beginn, Miete zuerst, Rest eingeklappt', { skip }, async () => {
  for (const [device, width, height] of [['desktop', 1440, 900], ['klein', 1280, 800], ['handy', 390, 844]]) {
    const page = await visit('/units/U-0003?tab=agreement', width, height);
    await page.locator('[data-block="Mietverhältnisse"]').getByRole('button', { name: 'Neu' }).click();
    const dialog = page.locator('.bh-modal');
    await dialog.locator('input[name="cold"]').waitFor();
    const order = await dialog.locator('.bh-modal-body [data-field]').evaluateAll((els) => els.filter((e) => e.checkVisibility()).map((e) => e.dataset.field));
    assert.deepEqual(order, ['contact_ref', 'unit', 'start_on', 'utility_arrangement', 'heating_arrangement', 'cold', 'service', 'heating']);
    assert.equal(await dialog.locator('details.pr-more').getAttribute('open'), null);
    assert.equal(await dialog.locator('details.pr-more > summary').evaluate((e) => getComputedStyle(e).display), 'list-item', 'Aufklapp-Zeichen sichtbar');
    assert.match(await dialog.locator('[data-pick="unit"] [data-current]').textContent(), /WE 2/);
    assert.deepEqual(await overflow(page), []);
    await shot(page, `${device}-mietverhaeltnis-neu`);
    await page.context().close();
  }
});

test('Konto im selben Schritt zugeordnet; Archiv stellt wieder her; Abgleich verbindet', { skip }, async () => {
  const page = await visit('/units/U-0003?tab=accounts', 1440, 900);
  await page.locator('[data-block="Konten"]').getByRole('button', { name: 'Neu' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('input[name="holder"]').fill('Erika Mustermann');
  await dialog.locator('input[name="label"]').fill('Zweitkonto');
  await dialog.locator('input[name="iban"]').fill('DE02120300000000202051');
  await dialog.locator('input[name="valid_from"]').fill('01.01.2025');
  await dialog.locator('[type="submit"]').click();
  await page.getByText('Mieteingang: Zweitkonto').waitFor();
  await page.context().close();

  const r = require('../lib/records');
  const spare = r.create('unit', { building: 'B-0001', unit_no: 'K 9', kind: 'cellar' }, me);
  r.archive('unit', spare.number, { version: spare.version }, me);
  for (const [device, width, height] of [['klein', 1280, 800], ['handy', 390, 844], ['desktop', 1440, 900]]) {
    const view = await visit('/archive', width, height);
    await view.getByText('K 9').waitFor();
    assert.deepEqual(await overflow(view), []);
    await shot(view, `${device}-archiv`);
    if (device === 'desktop') {
      await view.getByRole('button', { name: 'Wiederherstellen' }).click();
      await view.getByText('Nichts archiviert.').waitFor();
    }
    await view.context().close();
  }

  for (const [device, width, height] of [['klein', 1280, 800], ['handy', 390, 844], ['desktop', 1440, 900]]) {
    const view = await visit('/units', width, height);
    await view.route('**/api/suggestions', (route) => route.fulfill({ json: { units: [{ ref: 'muster|we2', label: 'Beispielweg 7, WE 2' }], contracts: [], units_shown: '1 von 1', contracts_shown: '0 von 0' } }));
    await view.goto(`${base()}/properties/suggestions`);
    await view.getByRole('button', { name: 'Mit vorhandener Einheit verbinden' }).click();
    await view.locator('.bh-modal [data-pick="unit"]').waitFor();
    await view.keyboard.press('Escape');
    assert.doesNotMatch(await view.locator('#page-host').textContent(), /0 von 0/);
    if (width > 500) {
      const icon = (label) => view.locator('.bhs-sb-label', { hasText: label }).first().locator('xpath=..').locator('.bhs-sb-icon').innerHTML();
      assert.notEqual(await icon('Aus Finanzen übernehmen'), await icon('Gebäude'), 'Die Übernahme hat ein eigenes Symbol');
    }
    assert.deepEqual(await overflow(view), []);
    const text = await view.locator('.pr-list .pr-row-text').first().boundingBox();
    assert.ok(text.width >= 180, `Text neben den Knöpfen nur ${Math.round(text.width)} px bei ${width}`);
    await shot(view, `${device}-abgleich`);
    await view.context().close();
  }
  assert.deepEqual(errors, []);
});

test('Escape schließt nur den Dialog, das Seitenpanel bleibt', { skip }, async () => {
  const page = await visit('/units/U-0001', 1440, 900);
  await page.getByRole('button', { name: 'Ändern' }).first().click();
  await page.locator('dialog.bh-modal[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.bh-modal').waitFor({ state: 'detached' });
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.bh-sd-body .pr-box').count() > 0, true, 'Panel ist noch offen');
  assert.match(page.url(), /\/units\/U-0001/);
  await page.context().close();
});
