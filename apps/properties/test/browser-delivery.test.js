'use strict';
/** Browser: a released statement: its letter, the handover to BH Versand (one and the whole year), sending and receipt, „Erledigt“. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { skip, me, data, errors, visit, overflow, repairs, last } = require('./browser-stubs');
const { more } = require('./browser-app');

const utility = () => require('../lib/utility');
const records = () => require('../lib/records');
const released = (agreement) => {
  const draft = utility().saveDraft(agreement, { year: last }, me);
  utility().release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Beispielfall' }, me);
  return draft.statement.number;
};
let filled = false;
function fill() {
  if (filled) return;
  repairs(me);
  const statement = records().list('cost_statement', { unit: 'U-0001' }).items[0];
  records().update('cost_statement', statement.number, { document_ref: 'D000001', version: statement.version }, me);
  released('RA-0001');
  filled = true;
}

/** A further flat of the year with its own tenant; → number of its released statement. */
function another(n, tenant) {
  const make = (object, body) => records().create(object, body, me).number;
  const unit = make('unit', { building: 'B-0001', unit_no: `WE ${n}`, kind: 'flat', area_sqm: 40 });
  const start = `${last - 1}-01-01`;
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, children: {
    agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: `C00001${n % 10}`, contact_label: tenant }],
    term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: start }, { kind: 'service_advance', amount_cents: 1000, valid_from: start }] } });
  make('property_role', { unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Erika Mustermann', share_pct: 100 });
  make('account_assignment', { bank_account: 'BA-0001', unit, purpose: 'rent' });
  make('cost_statement', { unit, period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 36500 }] } });
  return released(agreement);
}

/** The draft as the browser gets it; the watermark is read where pdftotext is installed. */
async function watermarked(page, link) {
  const out = await link.evaluate(async (a) => {
    const r = await fetch(a.href);
    return { type: r.headers.get('content-type'), bytes: [...new Uint8Array(await r.arrayBuffer())] };
  });
  assert.match(out.type, /application\/pdf/);
  let text;
  try { text = execFileSync('pdftotext', ['-raw', '-', '-'], { input: Buffer.from(out.bytes), encoding: 'utf8' }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  assert.match(text.replace(/\s/g, ''), /ENTWURF/);
}

test('Brief freigeben, an Versand übergeben (nur einmal), dann Versand und Zugang: „Erledigt“', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  const letter = page.locator('[data-letter]');
  const state = page.locator('[data-letter-state]');
  const box = page.locator('[data-delivery]');
  const dialog = page.locator('.bh-modal');
  await state.getByText('Noch kein Brief freigegeben.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'An Versand übergeben' }).count(), 0, 'no handover without a released letter');
  assert.equal(await page.getByRole('button', { name: 'Brief freigeben' }).count(), 0, 'released only beside the loaded preview');
  await page.getByRole('button', { name: 'Brief prüfen und freigeben' }).click();
  await watermarked(page, page.getByRole('link', { name: 'Entwurf ansehen (PDF)' }));
  await letter.getByRole('button', { name: /\(D000001\)/ }).click();
  await letter.locator('li input[data-field="label"]').waitFor();
  await page.locator('[data-pages]', { hasText: 'D000001' }).waitFor();
  await page.getByRole('button', { name: 'Brief freigeben' }).click();
  await dialog.locator('[type="submit"]').click();
  await dialog.getByRole('alert').getByText('Bitte bestätigen, dass die Seiten geprüft sind').waitFor();
  await dialog.locator('input[name="pages"]').check();
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await state.getByText(/Brief NB-0001, Fassung 1/).waitFor();
  await page.getByRole('link', { name: 'Brief ansehen (PDF)' }).waitFor();
  const send = page.getByRole('button', { name: 'An Versand übergeben' });
  assert.equal(await send.count(), 1);
  await send.click();
  await state.getByText(/An BH Versand übergeben \(VS-0001\)/).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Sendung in BH Versand öffnen' }).getAttribute('href'), '/dispatch/s/VS-0001');
  assert.equal(data.shipments.length, 1);
  assert.equal(await send.count(), 0, 'handed over: the one main button is the link to the shipment');
  await require('../lib/letter').handOver(require('../lib/records').list('utility_statement', { agreement: 'RA-0001' }).items[0].number, {}, me);
  assert.equal(data.shipments.length, 1, 'handed over twice makes no second shipment');
  await page.getByRole('tab', { name: 'Abrechnung' }).click();
  await box.getByText('VS-0001').waitFor(); // without reloading the page
  await box.getByRole('button', { name: 'Versand und Zugang eintragen' }).click();
  await dialog.locator('input[name="sent_on"]').fill('01.12.' + (last + 1));
  await dialog.locator('input[name="received_on"]').fill('03.12.' + (last + 1));
  await dialog.locator('[data-pick="sent_via"] button').click();
  await page.getByRole('option', { name: 'Post' }).click();
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await box.locator('.pr-badge', { hasText: 'Erledigt' }).waitFor();
  assert.match(await box.textContent(), /Einwendungen bis/);
  assert.deepEqual(await overflow(page), []);
  await page.goto(page.url().replace(/\/statements\/.*/, `/statements?view=done&year=${last}`));
  await page.locator('.bhdt tbody tr a').first().waitFor();
  assert.equal(await page.locator('.bhlp-chip.is-active').textContent(), 'Erledigt 1');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Alle offenen Briefe des Jahres übergeben: Rückfrage und Ergebnis je Mieter', { skip }, async () => {
  fill();
  const ready = another(11, 'Paula Beispiel');
  const without = another(12, 'Moritz Beispiel');
  await require('../lib/letter').release(ready, { previous: null, check: (await require('../lib/letter').preview(ready, {}, me)).check }, me);
  const before = data.shipments.length;
  const page = await visit(`/statements/RA-0001/${last}`, 390, 844);
  const all = () => more(page, `Alle offenen Briefe ${last} übergeben`);
  const dialog = page.locator('.bh-modal');
  await page.getByRole('tab', { name: 'Vorschau' }).click();
  await page.locator('[data-pages]').waitFor();
  assert.equal(await page.locator('.bh-rm iframe').count(), 0, 'on the phone a button opens the PDF');
  const low = await page.locator('.bh-rm button, .bh-rm a.bh-btn, .bh-rm .bh-input, .bh-rm summary').evaluateAll((els) => els
    .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.name));
  assert.deepEqual(low, [], 'every control at least 44 px on the phone');
  await all();
  await dialog.getByText('Dort wird geprüft und abgesendet.', { exact: false }).waitFor();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(data.shipments.length, before, 'asked first');
  await all();
  await dialog.getByRole('button', { name: 'Übergeben' }).click();
  await dialog.getByRole('heading', { name: '1 übergeben, 1 offen' }).waitFor();
  const result = await dialog.locator('li').allTextContents();
  assert.match(result[0], new RegExp(`^Paula Beispiel \\(${ready}\\): Sendung VS-\\d{4}`));
  assert.equal(result[1], `Moritz Beispiel (${without}): offen: Brief noch nicht freigegeben`);
  assert.equal(await dialog.getByRole('button').count(), 1);
  assert.deepEqual(await overflow(page), []);
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(data.shipments.length, before + 1);
  assert.deepEqual(errors, []);
  await page.context().close();
});
