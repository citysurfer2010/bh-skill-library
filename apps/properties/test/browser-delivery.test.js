'use strict';
/** Browser: a released statement: its letter, „Jetzt verschicken“ (BH Versand is a fake), the handover of a year, receipt, „Erledigt“. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { shot, skip, me, data, versand, errors, visit, overflow, repairs, last } = require('./browser-stubs');
const { more, step, goto } = require('./browser-app');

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
  // a paper of its own: the owners' statement is never proposed as an attachment
  records().create('cost_statement', { unit: 'U-0001', period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'own', status: 'complete', document_ref: 'D000001' }, me);
  records().create('link', { agreement: 'RA-0001', kind: 'case', ref: 'V000001', label: 'Nebenkosten' }, me);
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

const today = () => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
const sends = () => versand.calls.filter(([p]) => p === '/send');

test('Brief freigeben, mit einem Knopf verschicken (nur einmal), Stand, Vorgang und Zugang: „Erledigt“', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  const state = page.locator('[data-letter-state]:visible');
  const box = page.locator('[data-delivery]');
  const dialog = page.locator('.bh-modal');
  const release = step(page, 'Brief freigeben');
  const send = step(page, 'Jetzt verschicken');
  // released only beside the loaded preview: while it loads the button is off
  let go; const held = new Promise((r) => { go = r; });
  await page.route('**/letter-preview.pdf*', async (r) => { await held; await r.fallback(); });
  await page.locator('[data-pane="approve"]').getByText('Der Brief wird geprüft').waitFor();
  assert.equal(await release.isDisabled(), true);
  go();
  await state.getByText('Noch kein Brief freigegeben.').waitFor();
  assert.equal(await send.count(), 0, 'nothing to send without a released letter');
  await watermarked(page, page.locator('[data-pdf-link]'));
  await goto(page, 'attachments');
  await page.locator('[data-att="add"][data-ref="D000001"]').click();
  await page.locator('.pr-att[data-ref="D000001"]').waitFor();
  await page.locator('[data-total]', { hasText: 'mit Anlagen' }).waitFor();
  await page.locator('[data-pane="attachments"]').getByText('keine Daten anderer Eigentümer').waitFor();
  await goto(page, 'approve');
  assert.match(await page.locator('[data-pane="approve"]').textContent(), /keine Daten anderer Eigentümer/);
  assert.equal(await page.locator('[data-pane="approve"] input[type="checkbox"]').count(), 0, 'nothing to tick');
  await release.click(); // no second window
  await send.waitFor();
  assert.equal(await dialog.count(), 0);
  await state.getByText(/Brief NB-0001, Fassung 1/).waitFor();
  await page.locator('[data-pages]', { hasText: 'Freigegebener Brief' }).waitFor();

  // the confirmation shows what BH Versand would send; closing it sends nothing, the shipment stays
  await send.click();
  await dialog.getByRole('heading', { name: 'Abrechnung verschicken' }).waitFor();
  assert.match(await dialog.textContent(), /Per E-Mail[\s\S]*erika@beispiel\.de[\s\S]*Betreff[\s\S]*Die E-Mail kostet nichts[\s\S]*V000001/);
  assert.equal(await dialog.getByRole('link', { name: 'Sendung in BH Versand öffnen' }).getAttribute('href'), '/dispatch/s/VS-0001');
  await dialog.getByRole('switch', { name: 'Per Post' }).click();
  await dialog.getByText(/10,00\s€, danach 9,04\s€/).waitFor();
  await dialog.getByRole('radio', { name: 'Beidseitig' }).click();
  await dialog.getByText('Brief mit Druck, 2 Blatt').waitFor();
  assert.equal(data.shipments[0].duplex, true, 'the print is saved in the shipment');
  await dialog.getByRole('switch', { name: 'Einwurf-Einschreiben' }).click();
  await dialog.getByText(/3,31/).waitFor();
  assert.match(await dialog.locator('.pr-costs').textContent(), /0,96\s€[\s\S]*2,35\s€[\s\S]*3,31\s€/);
  await shot(page, '1440-4-versandfenster');
  await dialog.getByRole('switch', { name: 'Per Post' }).click();
  await dialog.getByText('Die E-Mail kostet nichts').waitFor();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual([sends().length, data.shipments.length], [0, 1]);
  await page.reload();
  await page.getByText('Liegt in BH Versand, noch nicht gesendet.').waitFor();
  assert.equal(await page.locator('[aria-current="step"]').getAttribute('data-step'), 'send');

  await send.click();
  await dialog.getByRole('button', { name: 'Verbindlich versenden' }).dblclick();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.pr-nk-ways').getByText(`E-Mail: Versendet am ${today()}`).waitFor();
  assert.equal(sends().length, 1, 'a double click sends once');
  assert.deepEqual(versand.calls.filter(([p]) => p !== '/preview' && !p.endsWith('/case/sent')).map(([p]) => p).slice(-2), ['/shipments/VS-0001/review', '/send'], 'checked, then sent');
  await box.locator('.pr-badge, dd').first().waitFor();
  await box.getByText(today()).waitFor(); // the date BH Versand reports stands in the statement
  assert.equal(data.shipments[0].case_sent, true, 'the case is marked');
  await page.reload();
  await page.locator('.pr-nk-ways').getByText(/E-Mail: Versendet am/).waitFor();
  assert.equal(await send.count(), 0, 'sent: the one main button is the link to the shipment');
  assert.equal(await page.locator('.pr-nk-foot [data-main] a.bh-btn-primary').getAttribute('href'), '/dispatch/s/VS-0001');
  await require('../lib/letter').handOver(require('../lib/records').list('utility_statement', { agreement: 'RA-0001' }).items[0].number, {}, me);
  assert.equal(data.shipments.length, 1, 'handed over twice makes no second shipment');

  await box.getByRole('button', { name: 'Zugang eintragen' }).click();
  await shot(page, '1440-4-zugang');
  await dialog.locator('input[name="received_on"]').fill(today());
  await dialog.getByLabel('Hinweise (freiwillig)').fill('Persönlich bestätigt');
  await dialog.locator('[type="submit"]').click();
  await dialog.waitFor({ state: 'detached' });
  await box.locator('.pr-badge', { hasText: 'Erledigt' }).waitFor();
  assert.match(await box.textContent(), /Einwendungen bis[\s\S]*Persönlich bestätigt/);
  assert.deepEqual(await overflow(page), []);
  await page.goto(page.url().replace(/\/statements\/.*/, `/statements?view=done&year=${last}`));
  await page.locator('.bhdt tbody tr a').first().waitFor();
  assert.equal(await page.locator('.bhlp-chip.is-active').textContent(), 'Erledigt 1');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Versand, der scheitert oder unklar bleibt, steht im Klartext da; unklar wird nie von hier wiederholt', { skip }, async () => {
  fill();
  const number = another(13, 'Clara Beispiel');
  const letters = require('../lib/letter');
  await letters.release(number, { previous: null, check: (await letters.preview(number, {}, me)).check }, me);
  const agreement = records().get('utility_statement', number).agreement;
  const page = await visit(`/statements/${number}`, 1440, 900);
  const dialog = page.locator('.bh-modal');
  const confirm = async () => {
    await step(page, 'Jetzt verschicken').click();
    await dialog.getByRole('button', { name: 'Verbindlich versenden' }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  versand.run = { phase: 'failed', error: 'Die Anschrift passt nicht zum Brief' };
  await confirm();
  await page.getByText('Nicht versendet: Die Anschrift passt nicht zum Brief').waitFor();
  assert.equal(await step(page, 'Jetzt verschicken').isEnabled(), true);
  versand.run = null; versand.outcome = 'unklar';
  await confirm();
  await page.locator('.pr-nk-ways').getByText(/E-Mail: Ausgang unklar/).waitFor();
  assert.equal(await step(page, 'Jetzt verschicken').count(), 0);
  await page.locator('.pr-nk-foot [data-main]').getByRole('link', { name: 'In BH Versand klären' }).waitFor();
  versand.outcome = 'gesendet';
  assert.ok(agreement);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('„Freigeben“: ändert sich der Brief oder scheitert er, steht da, was erledigt ist, und nur der Rest wird angeboten', { skip }, async () => {
  fill();
  const number = another(14, 'Doris Beispiel');
  const u = utility();
  const agreement = records().get('utility_statement', number).agreement;
  // a fresh draft of the year before for the same flat
  records().create('cost_statement', { unit: records().list('unit', { q: 'WE 14' }).items[0].number, period_from: `${last - 1}-01-01`, period_to: `${last - 1}-12-31`, source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 36500 }] } }, me);
  const draft = u.saveDraft(agreement, { year: last - 1 }, me).statement.number;
  const page = await visit(`/statements/${draft}`, 1440, 900);
  let changed = false;
  await page.route('**/letter-check*', async (r) => {
    if (changed || records().get('utility_statement', draft).status !== 'released') return r.fallback();
    changed = true; // only the check of the release differs: the page then loads the preview anew by itself
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ check: 'anders' }) });
  });
  await goto(page, 'approve');
  await page.locator('textarea[name="missing_reason"]').fill('Heizung rechnet der Mieter selbst ab');
  await step(page, 'Freigeben').click();
  await page.getByText('Die Abrechnung ist freigegeben, der Brief noch nicht: Der Brief hat sich seit der Vorschau geändert').waitFor();
  assert.equal(require('../lib/letter').status(draft).letter, null);
  await step(page, 'Brief freigeben').waitFor();
  assert.equal(await step(page, 'Freigeben').count(), 0);
  await step(page, 'Brief freigeben').click();
  await step(page, 'Jetzt verschicken').waitFor();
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
  await page.locator('[data-doc-open]').click();
  await page.locator('[data-letter-pane] .pr-nk-pdf canvas').first().waitFor(); // the viewer shows the pages on the phone too
  await page.locator('[data-doc-close]').click();
  const low = await page.locator('.bh-rm button, .bh-rm a.bh-btn, .bh-rm .bh-input, .bh-rm summary').evaluateAll((els) => els
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.name));
  assert.deepEqual(low, [], 'every control at least 44 px on the phone');
  await all();
  await dialog.getByText('Dort wird geprüft und abgesendet.', { exact: false }).waitFor();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(data.shipments.length, before, 'asked first');
  await all();
  await dialog.getByRole('button', { name: 'Übergeben' }).click();
  await dialog.getByRole('heading', { name: /^1 übergeben, \d+ offen$/ }).waitFor();
  const result = await dialog.locator('li').allTextContents();
  assert.match(result[0], new RegExp(`^Paula Beispiel \\(${ready}\\): Sendung VS-\\d{4}`));
  assert.ok(result.includes(`Moritz Beispiel (${without}): offen: Brief noch nicht freigegeben`), result.join(' | '));
  assert.equal(await dialog.getByRole('button').count(), 1);
  assert.deepEqual(await overflow(page), []);
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(data.shipments.length, before + 1);
  assert.deepEqual(errors, []);
  await page.context().close();
});
