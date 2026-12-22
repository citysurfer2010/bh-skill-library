'use strict';
/** Browser: release without costs only with a reason, two heating sources, a gone repair, one number for a retroactive resolution, a successor WEG account. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, last, errors, visit, overflow, payments, repairs } = require('./browser-stubs');
const { goto } = require('./browser-app');

let filled = null;
const fill = () => { filled = filled || (require('./seed').more(me), repairs(me), payments(me)); return filled; };
const records = () => require('../lib/records');
const done = async (page) => { assert.deepEqual(await overflow(page), []); assert.deepEqual(errors, []); await page.context().close(); };

test('Reparatur, die es in BH Vorgänge nicht mehr gibt: nur noch ablehnen; Klausel steht intern am Mietverhältnis', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  await page.getByRole('checkbox', { name: 'Armatur in der Küche' }).check();
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await page.locator('[data-repairs] .pr-badge', { hasText: 'Übernommen' }).waitFor();
  data.costs.splice(data.costs.findIndex((c) => c.id === 1), 1);
  await page.reload();
  await page.locator('[data-repairs]').getByText('Ankreuzen und „Ablehnen“').waitFor();
  await page.getByRole('checkbox', { name: 'Armatur in der Küche' }).check();
  await page.getByRole('button', { name: 'Ablehnen', exact: true }).click();
  await page.locator('[data-repairs]').getByText('Ankreuzen und „Ablehnen“').waitFor({ state: 'detached' });
  await page.goto(page.url().replace(/\/statements\/.*/, '/agreements/RA-0001?tab=related'));
  await page.locator('[data-block="Reparaturentscheidungen"]').getByText('Intern:').waitFor();
  await done(page);
});

test('Heizkosten aus zwei Quellen: beide Beträge sehen, eine wählen', { skip }, async () => {
  fill();
  records().create('cost_statement', { unit: 'U-0001', period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'meter', status: 'complete', children: { cost_item: [{ cost_type: 'heating', amount_cents: 90000, co2_landlord_cents: 0 }] } }, me);
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  const amounts = page.locator('[data-source-amounts]');
  await amounts.getByText(/Messdienst: Heizkosten 900,00/).waitFor();
  await amounts.getByText(/Hausgeldabrechnung der WEG: Heizkosten/).waitFor();
  await page.locator('[data-source-pick] button').click();
  await page.getByRole('option', { name: 'Messdienst' }).click();
  const chosen = page.getByText('Heizkosten nur aus Messdienst gerechnet');
  await chosen.waitFor({ state: 'attached' });
  if (await page.locator('[data-hints]:not([open])').count()) await page.locator('[data-hints] > summary').click(); // more than two hints are folded away
  await chosen.waitFor();
  await done(page);
});

test('Freigabe ohne Heizkostenposten nur mit Grund', { skip }, async () => {
  fill();
  records().create('cost_statement', { unit: 'U-0001', period_from: `${last - 1}-01-01`, period_to: `${last - 1}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 38650 }] } }, me);
  const page = await visit(`/statements/RA-0001/${last - 1}`, 390, 844);
  await page.locator('.pr-nk-foot [data-go="save"]').click();
  await page.getByText('Freigabe nur mit Grund').first().waitFor();
  await page.locator('.pr-nk-foot [data-step="attachments"]').waitFor(); // saved
  await goto(page, 'approve');
  const pane = page.locator('[data-pane="approve"]');
  const submit = page.locator('.pr-nk-foot [data-go="approve"]:enabled');
  await submit.waitFor();
  assert.ok(await pane.locator(':scope > *').first().evaluate((el) => el.matches('.pr-hint.is-blocking')), 'the red hint first');
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const at = await submit.boundingBox();
    assert.ok(at.y >= 0 && at.y + at.height <= height, `the button is in view at ${width}×${height}: ${JSON.stringify(at)}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await pane.locator('input[type="checkbox"]').count(), 0, 'nothing to tick, only the reason is asked');
  await submit.click();
  await pane.getByText('Bitte den Grund angeben.').waitFor();
  await pane.locator('textarea[name="missing_reason"]').fill('Heizung zahlt der Mieter direkt');
  assert.deepEqual(await overflow(page), []);
  await submit.click();
  await page.locator('[aria-current="step"][data-step="send"]').waitFor({ state: 'attached' });
  await goto(page, 'check'); // the phone shows one step at a time
  await page.getByText('Ohne fehlende Posten freigegeben, weil: Heizung zahlt der Mieter direkt').waitFor();
  await done(page);
});

test('Rückwirkender Beschluss: eine Zahl bei den laufenden Zahlungen, „Erledigt am“ räumt sie weg', { skip }, async () => {
  fill();
  records().create('charge', { unit: 'U-0001', kind: 'house_money', amount_cents: 28500, valid_from: `${last + 1}-01-01`, status: 'resolved', resolved_on: `${last + 1}-03-15`, document_ref: 'D000001' }, me);
  const page = await visit('/payments', 390, 844);
  const number = page.locator('.pr-todo', { hasText: 'Jetzt zu überweisen' });
  await number.waitFor();
  assert.equal(await number.count(), 1);
  assert.deepEqual(await overflow(page), []);
  await page.getByRole('button', { name: 'Erledigt am eintragen' }).click();
  const dialog = page.locator('.bh-modal');
  await dialog.locator('input[name="retro_settled_on"]').fill(require('../lib/format').date(require('../lib/dates').today()));
  await dialog.locator('[type="submit"]').click();
  await number.waitFor({ state: 'detached' });
  await done(page);
});

test('Bestätigtes WEG-Konto: IBAN gesperrt, „Neues Konto ab …“ legt den Nachfolger an', { skip }, async () => {
  const { weg } = fill();
  const account = records().get('bank_account', weg);
  records().update('bank_account', weg, { phone_confirmed_on: `${last}-01-10`, version: account.version }, me);
  const page = await visit(`/accounts/${weg}`, 1440, 900);
  await page.getByRole('button', { name: 'Ändern' }).first().click();
  const dialog = page.locator('.bh-modal');
  await dialog.getByText('IBAN gesperrt').waitFor();
  assert.equal(await dialog.locator('input[name="iban"]').count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Neues Konto ab …' }).click();
  await dialog.locator('input[name="from"]').fill(`01.01.${last + 2}`);
  await dialog.locator('input[name="iban"]').fill('DE02 1001 0010 0006 8201 01');
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  const added = records().list('bank_account', { kind: 'weg' }).items.find((a) => a.number !== weg);
  assert.equal(added.valid_from, `${last + 2}-01-01`);
  await done(page);
});
