'use strict';
/**
 * Browser: every new or changed view at 1440, 1280, 390×844 and 844×390 without overflow; with SHOTS=<folder> also pictures.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, iban, last, errors, visit, shot, overflow, payments, repairs } = require('./browser-stubs');
const { goto } = require('./browser-app');

const SIZES = [['1440', 1440, 900], ['1280', 1280, 800], ['390', 390, 844], ['844', 844, 390]];
let ids = null;
function fill() {
  if (ids) return ids;
  const r = require('../lib/records');
  require('./seed').more(me);
  ids = payments(me);
  repairs(me);
  data.bookings.push({ account: iban.rent, booked_on: `${last + 1}-12-03`, amount_cents: -33300, iban: iban.gym, counterparty: 'WEG Musterstraße 3a', text: `Hausgeld 12/${last + 1}` });
  const utility = require('../lib/utility');
  const draft = utility.saveDraft('RA-0001', { year: last - 1 }, me);
  ids.released = draft.statement.number;
  r.create('link', { building: 'B-0001', kind: 'drive_file', ref: 'https://beispiel.de/ordner', label: 'Objektordner' }, me);
  ids.meter = r.create('meter', { unit: 'U-0001', kind: 'cold_water', meter_no: 'KW-100', measure_unit: 'm3' }, me).number;
  r.create('meter_reading', { meter: ids.meter, read_on: `${last}-12-31`, value: 120.5, occasion: 'year_end', source: 'own' }, me);
  r.create('deposit_settlement', { deposit: 'KT-0001', settled_on: require('../lib/dates').today() }, me);
  return ids;
}

/** name, address, what to wait for, what to do then (scroll or open a dialog) */
const views = () => [
  ['zahlungen', '/payments', '[data-payment]'],
  ['reparaturen', `/repairs?year=${last}`, '.bhdt tbody tr a'],
  ['vertraege', '/contracts', '.bhdt tbody tr a'],
  ['vertraege-unbekannt', '/contracts?view=check_unknown', '.bhdt tbody tr'],
  ['konten-weg', '/accounts?view=weg', '.bhdt tbody tr a'],
  ['konten-beendet', '/accounts?view=ended', '.bhdt tbody tr'],
  ['einheit', '/units/U-0001', '[data-weg] .pr-part'],
  ['einheit-verwandt', '/units/U-0001?tab=related', '[data-block="Zähler"]', (p) => p.locator('[data-block="Zähler"]').scrollIntoViewIfNeeded()],
  ['liegenschaft', '/properties/P-0001', '[data-block="WEG-Konten"]'],
  ['gebaeude-verwandt', '/buildings/B-0001?tab=related', '[data-block="Verweise"]', (p) => p.locator('[data-block="Verweise"]').scrollIntoViewIfNeeded()],
  ['mietverhaeltnis', '/agreements/RA-0001', '[data-block="costs-agreed"]', (p) => p.locator('[data-block="costs-agreed"]').scrollIntoViewIfNeeded()],
  ['vorschau', `/statements/RA-0001/${last}`, '[data-repairs] [data-proposal]', (p) => p.locator('.pr-calc').scrollIntoViewIfNeeded()],
  ['vorschau-reparaturen', `/statements/RA-0001/${last}`, '[data-repairs] [data-proposal]', (p) => p.locator('[data-repairs] [data-decide]').first().scrollIntoViewIfNeeded()],
  ['hausgeldvertrag', () => `/contracts/${ids.contract}`, '[data-block="payment"]'],
  ['weg-konto', () => `/accounts/${ids.weg}`, '[data-block="account"]'],
  ['kaution-abrechnung', '/deposits/KT-0001', '[data-block="settlements"]', (p) => p.locator('[data-block="settlements"]').scrollIntoViewIfNeeded()],
  ['zaehler', () => `/meters/${ids.meter}`, '[data-block="readings"]'],
  ['dialog-konto', '/accounts', '.bhdt tbody tr a', async (p) => { await p.getByRole('button', { name: 'Neues Konto' }).click(); await p.locator('.bh-modal [data-field="kind"]').waitFor(); }],
  ['dialog-bank-geaendert', '/payments?view=adjust', '[data-payment]', async (p) => { await p.getByRole('button', { name: 'In der Bank geändert' }).click(); await p.locator('.bh-modal input[name="changed_on"]').waitFor(); }],
  ['dialog-wechsel', '/properties/P-0001', '[data-block="WEG-Konten"]', async (p) => { await p.getByRole('button', { name: 'Verwaltungswechsel' }).click(); await p.locator('.bh-modal input[name="from"]').waitFor(); }],
  ['dialog-wechsel-vorschau', '/properties/P-0001', '[data-block="WEG-Konten"]', async (p) => {
    await p.getByRole('button', { name: 'Verwaltungswechsel' }).click();
    await p.locator('.bh-modal input[name="from"]').fill(`01.01.${last + 2}`);
    await p.locator('.bh-modal input[name="iban"]').fill('DE02 1001 0010 0006 8201 01');
    await p.locator('.bh-modal [type="submit"]').click();
    await p.getByText('Das endet').waitFor();
  }],
];

for (const [device, width, height] of SIZES) {
  test(`neue Ansichten bei ${width}×${height}`, { skip }, async () => {
    fill();
    for (const [name, url, ready, then] of views()) {
      const page = await visit(typeof url === 'function' ? url() : url, width, height);
      await page.locator(ready).first().waitFor();
      await page.waitForLoadState('networkidle');
      if (then) await then(page);
      assert.deepEqual(await overflow(page), [], `${name} ${width}`);
      await shot(page, `${device}-${name}`);
      await page.context().close();
    }
    assert.deepEqual(errors, []);
  });
}

test('Versand-Block der freigegebenen Abrechnung in allen Größen', { skip }, async () => {
  fill();
  const utility = require('../lib/utility');
  // a flat is not released without the statement of the owners
  require('../lib/records').create('cost_statement', { unit: 'U-0001', period_from: `${last - 1}-01-01`, period_to: `${last - 1}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 38650 }] } }, me);
  const draft = utility.saveDraft('RA-0001', { year: last - 1, version: utility.preview('RA-0001', { year: last - 1 }).statement.version }, me).statement;
  utility.release(draft.number, { version: draft.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Heizung zahlt der Mieter direkt' }, me);
  for (const [device, width, height] of SIZES) {
    const page = await visit(`/statements/RA-0001/${last - 1}`, width, height);
    await goto(page, 'send');
    await page.locator('[data-delivery]').waitFor();
    await page.locator('[data-delivery]').scrollIntoViewIfNeeded();
    assert.deepEqual(await overflow(page), []);
    await shot(page, `${device}-versand`);
    await page.context().close();
  }
});

test('Freigabedialog, zwei Heizquellen, rückwirkende Zahl und „Neues Konto ab …“ in allen Größen', { skip }, async () => {
  const known = fill();
  const r = require('../lib/records');
  const utility = require('../lib/utility');
  const statement = (year, source, item) => r.create('cost_statement', { unit: 'U-0001', period_from: `${year}-01-01`, period_to: `${year}-12-31`, source, status: 'complete', children: { cost_item: [item] } }, me);
  statement(last - 2, 'weg', { cost_type: 'water', amount_cents: 38650 });
  utility.saveDraft('RA-0001', { year: last - 2 }, me);
  statement(last, 'meter', { cost_type: 'heating', amount_cents: 90000, co2_landlord_cents: 0 });
  r.create('charge', { unit: 'U-0001', kind: 'house_money', amount_cents: 35500, valid_from: `${last + 1}-01-01`, status: 'resolved', resolved_on: `${last + 1}-03-15`, document_ref: 'D000001' }, me);
  const more = [
    ['freigabe', `/statements/RA-0001/${last - 2}`, '[data-step="approve"]:enabled', async (p) => { await goto(p, 'approve'); await p.locator('textarea[name="missing_reason"]').waitFor(); }],
    ['heizquelle', `/statements/RA-0001/${last}`, '[data-inputs] > summary', async (p) => { await p.locator('[data-inputs] > summary').click(); await p.locator('[data-source-amounts] div').first().scrollIntoViewIfNeeded(); }],
    ['rueckwirkend', '/payments', '[data-settled]', (p) => p.locator('[data-settled]').first().scrollIntoViewIfNeeded()],
    ['neues-konto', `/accounts/${known.weg}`, '[data-block="account"]', async (p) => { await p.getByRole('button', { name: 'Neues Konto ab …' }).click(); await p.locator('.bh-modal input[name="from"]').waitFor(); }],
  ];
  for (const [device, width, height] of SIZES) {
    for (const [name, url, ready, then] of more) {
      const page = await visit(url, width, height);
      await page.locator(ready).first().waitFor();
      await page.waitForLoadState('networkidle');
      await then(page);
      assert.deepEqual(await overflow(page), [], `${name} ${width}`);
      await shot(page, `${device}-${name}`);
      await page.context().close();
    }
  }
  assert.deepEqual(errors, []);
});
