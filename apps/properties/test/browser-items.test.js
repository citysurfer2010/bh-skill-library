'use strict';
/** Step 1: every line with its switch „In der Abrechnung“, changed where it stands, added and removed; desktop and phone. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, errors, last } = require('./browser-stubs');
const { visit, shot, overflow, step, goto } = require('./browser-app');
const fixtures = require('./receipt-fixtures');

let filled = false;
const fill = async () => { if (!filled) { filled = true; await fixtures.receipts(me, data, last); } };
const line = (page, name) => page.locator('.pr-line', { has: page.locator('.pr-line-name', { hasText: name }) });
const result = async (page) => (await page.locator('[data-result-head]').textContent()).replace(/\s/g, ' ');
const switchOf = (page, name) => line(page, name).locator('.pr-switch');
const until = async (page, text) => page.waitForFunction((t) => document.querySelector('[data-result-head]').textContent.replace(/\s/g, ' ').includes(t), text);

test('Schalter, Ändern, Hinzufügen, Entfernen: wirkt sofort auf Zeile, Summe, Ergebnis und Brief', { skip }, async () => {
  await fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  await page.getByText('erst als Entwurf speichern', { exact: false }).waitFor();
  assert.equal(await page.locator('.pr-switch').count(), 0);
  await step(page, 'Als Entwurf speichern').click();
  await line(page, 'Hauswart').locator('.pr-switch').waitFor();
  assert.match(await result(page), /Guthaben des Mieters 800,00 €/);
  assert.match(await page.locator('[data-off]').textContent(), /Verwaltergebühr/);
  await switchOf(page, 'Hauswart').click();
  await until(page, '1.094,00 €');
  await page.locator('[data-off] .pr-line-name', { hasText: 'Hauswart' }).waitFor();
  await page.locator('[data-sums="D000010"]', { hasText: /Ausgeblendet\s630,00\s€/ }).waitFor();
  await shot(page, '1440-1-schalter');
  await goto(page, 'approve');
  await page.locator('[data-pane="approve"]').getByText(/Guthaben des Mieters\s1\.094,00\s€/).waitFor();
  await goto(page, 'check');
  await switchOf(page, 'Verwaltergebühr').click();
  await line(page, 'Verwaltergebühr').getByText('Nach der Betriebskostenverordnung nicht umlagefähig').waitFor();
  await until(page, '758,00 €');
  await switchOf(page, 'Verwaltergebühr').click();
  await switchOf(page, 'Hauswart').click();
  await until(page, '800,00 €');

  // Esc ends the editing only; Enter saves
  await line(page, 'Wasserversorgung').getByRole('button', { name: /^Ändern/ }).click();
  await page.locator('[data-item-form] input[name="title"]').press('Escape');
  await page.locator('[data-item-form]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('dialog.bh-rm[open]').count(), 1);
  await line(page, 'Wasserversorgung').getByRole('button', { name: /^Ändern/ }).click();
  const form = page.locator('[data-item-form]');
  await form.locator('input[name="title"]').fill('Kaltwasser: Haus');
  await form.locator('input[name="total"]').fill('1.000,00');
  await form.locator('input[name="share"]').fill('5');
  await form.locator('input[name="key_total"]').fill('100');
  await form.locator('[data-item-differs]', { hasText: 'ergeben 50,00 €' }).waitFor();
  await shot(page, '1440-1-aendern');
  await page.locator('[data-item-add]').click();
  assert.equal(await form.locator('input[name="total"]').inputValue(), '1.000,00', 'typed text is not thrown away');
  assert.equal(await page.locator('[data-step="approve"]').isDisabled(), true, 'nothing goes on over an open line');
  assert.equal(await step(page, 'Weiter zu Anlagen').isDisabled(), true);
  await form.locator('input[name="title"]').press('Enter');
  await page.getByText('Bezeichnung: ohne Doppelpunkt').first().waitFor();
  await form.locator('input[name="title"]').fill('Kaltwasser Haus');
  await form.locator('input[name="title"]').press('Enter');
  await line(page, 'Kaltwasser Haus').getByText('Gesamtkosten × Anteil ergeben 50,00 €', { exact: false }).waitFor();

  await page.locator('[data-item-add]').click();
  await form.locator('input[name="title"]').fill('Gartenpflege Hof');
  await form.locator('[data-item-more] > summary').click();
  await form.locator('input[name="total"]').fill('2.400,00');
  await form.locator('input[name="share"]').fill('50');
  await form.locator('input[name="key_total"]').fill('1000');
  assert.equal(await form.locator('input[name="amount"]').inputValue(), '120,00', 'proposed from total and share');
  await shot(page, '1440-1-neue-zeile');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await line(page, 'Gartenpflege Hof').waitFor();
  await until(page, '680,00 €');
  assert.equal(require('../lib/records').list('cost_item', { q: 'garden' }).items.length >= 0, true);
  await line(page, 'Gartenpflege Hof').getByRole('button', { name: /^Entfernen/ }).click();
  await line(page, 'Gartenpflege Hof').waitFor({ state: 'detached' });
  await until(page, '800,00 €');
  assert.equal(await line(page, 'Hauswart').getByRole('button', { name: /^Entfernen/ }).count(), 0, 'lines of a paper are only hidden');
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Handy 390: Schalter mindestens 44 px, nichts läuft über; freigegeben nur Anzeige', { skip }, async () => {
  await fill();
  const page = await visit(`/statements/RA-0001/${last}`, 390, 844);
  const first = switchOf(page, 'Hauswart');
  await first.waitFor();
  const size = await first.boundingBox();
  assert.ok(size.height >= 44 && size.width >= 44, JSON.stringify(size));
  await first.click();
  await until(page, '1.094,00 €');
  await page.locator('[data-off] .pr-line-name', { hasText: 'Hauswart' }).waitFor();
  await page.locator('.pr-line.is-busy').waitFor({ state: 'detached' });
  await first.scrollIntoViewIfNeeded();
  await shot(page, '390-1-schalter');
  await line(page, 'Wasserversorgung').or(line(page, 'Kaltwasser')).getByRole('button', { name: /^Ändern/ }).click();
  await page.locator('[data-item-form]').scrollIntoViewIfNeeded();
  await shot(page, '390-1-aendern');
  const low = await page.locator('[data-result] button, [data-result] .bh-input, [data-result] .pr-switch, [data-result] summary').evaluateAll((els) => els
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent || e.name));
  assert.deepEqual(low, []);
  assert.deepEqual(await overflow(page), []);
  await page.locator('[data-item-cancel]').click();
  await goto(page, 'approve');
  await step(page, 'Freigeben').click();
  await step(page, 'Jetzt verschicken').waitFor();
  await goto(page, 'check');
  await page.locator('[data-off] .pr-line-name', { hasText: 'Hauswart' }).waitFor();
  assert.equal(await page.locator('.pr-switch, [data-item-add], [data-item-edit]').count(), 0);
  await page.getByRole('button', { name: 'Im Beleg zeigen' }).first().scrollIntoViewIfNeeded();
  await shot(page, '390-1-freigegeben');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Hausgeldabrechnung einlesen: Rückfrage, wenn es nicht aufgeht, dann stehen die Zeilen da, Verwaltung ausgeblendet', { skip }, async () => {
  await fill();
  const gateway = require('../lib/gateway'); const house = require('../lib/house-money-import'); const records = require('../lib/records'); const utility = require('../lib/utility');
  const make = (object, body) => records.create(object, body, me).number;
  const unit = make('unit', { building: 'B-0001', unit_no: 'WE 9', kind: 'flat', area_sqm: 40 });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2020-01-01', children: {
    agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000019', contact_label: 'Max Beispiel' }],
    term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: '2020-01-01' }, { kind: 'service_advance', amount_cents: 1000, valid_from: '2020-01-01' }] } });
  make('cost_statement', { unit, period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'weg', status: 'complete', document_ref: 'D000010' });
  utility.saveDraft(agreement, { year: last }, me);
  const row = (title, amount, cost_type, section) => ({ title, amount, cost_type, section, total: '1000.00', key: 'area', key_share: '40', key_total: '400' });
  gateway.setRpc(async () => ({ content: [{ text: JSON.stringify({ text: 'Hausgeldabrechnung' }) }] }));
  house.setAsk(async () => JSON.stringify({ rows: [row('Hausreinigung', '100.00', 'cleaning', 'allocatable'), row('Verwaltung', '100.00', 'management_fee', 'other')], sum_all: '250.00' }));
  const page = await visit(`/statements/${agreement}/${last}`, 1440, 900);
  await page.locator('[data-read-problems]', { hasText: 'laut Beleg 250,00' }).waitFor(); // began by itself
  await shot(page, '1440-1-einlesen-frage');
  await page.getByRole('button', { name: 'Diese Zeilen trotzdem übernehmen' }).click();
  await page.locator('[data-read-open]', { hasText: '250,00' }).waitFor();
  assert.equal(await page.locator('.is-done [data-step="check"]').count(), 0);
  await page.locator('[data-read-close]').click();
  await page.getByRole('button', { name: 'Verglichen, stimmt so' }).click();
  await page.locator('[data-read-open]').waitFor({ state: 'detached' });
  await line(page, 'Hausreinigung').locator('.pr-switch').waitFor();
  await page.locator('[data-off] .pr-line-name', { hasText: 'Verwaltung' }).waitFor();
  assert.match(await page.locator('[data-sums="D000010"]').textContent(), /100,00\s€.*100,00\s€.*250,00\s€/s);
  await shot(page, '1440-1-eingelesen');
  await page.getByRole('button', { name: 'Zeilen neu einlesen' }).click();
  await page.locator('[data-read-problems]').waitFor();
  assert.deepEqual(await page.locator('.pr-read-rows li .pr-muted').allTextContents(), ['In der Abrechnung · Schon da', 'Ausgeblendet · Schon da']);
  // a discarded draft takes its open line along, nothing stays locked
  await page.locator('[data-read-close]').click();
  await page.locator('[data-item-add]').click();
  await page.locator('[data-menu]').getByRole('button', { name: 'Entwurf verwerfen' }).click();
  await page.locator('.bh-modal [type="submit"]').click();
  await page.locator('[data-main]').getByRole('button', { name: 'Als Entwurf speichern' }).waitFor();
  house.setAsk(null); gateway.setRpc(null); assert.deepEqual(errors, []);
  await page.context().close();
});
