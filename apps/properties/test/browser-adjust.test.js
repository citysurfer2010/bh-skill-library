'use strict';
/**
 * Browser: rent adjustments from the calculation to the consent. BH Versand's browser routes are a fake that counts what is sent.
 * Every step shows its consequence before the click; „Zurück“ closes what is on top. Needs Playwright; skipped where it is missing.
 */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/adjust-store');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* not installed here */ }
const skip = chromium ? false : 'Playwright ist nicht installiert';
let browser; let page; let flat; const sends = []; const errors = [];

let partial = false;
const shipment = () => ({ number: 'VS-0001', version: 1, status: partial ? 'Fehler' : sends.length ? 'Versendet' : 'Entwurf', ...(partial ? { body: 'Von Hand geändert' } : {}), recipients: [{ name: 'Erika Mustermann', email: 'erika.m@beispiel.de' }], email_on: true, post_on: false, registered: 'none', attachments: [{ id: 1, name: 'Mietanpassung.pdf' }],
  deliveries: partial && sends.length > 1 ? [{ channel: 'email', state: 'gesendet', sent_at: '2026-12-26T10:00:00Z', to_address: 'erika.m@beispiel.de' }, { channel: 'email', state: 'unklar', to_address: 'max.m@beispiel.de' }]
    : sends.length && !partial ? [{ channel: 'email', state: 'gesendet', sent_at: '2026-12-26T10:00:00Z' }] : [] });
function dispatch(route) {
  const url = new URL(route.request().url()).pathname.replace('/dispatch/api', '');
  const answer = (json) => route.fulfill({ json });
  if (url === '/preview') return answer({ balance_cents: 1000, items: [{ version: 1, subject: 'Mieterhöhung', body: 'Text', emails: ['erika.m@beispiel.de'], letter: false, problems: [], files: [{ id: 1, name: 'Mietanpassung.pdf', pages: 1 }] }] });
  if (url === '/send') { sends.push(1); return answer({ run: 'R1' }); }
  if (url === '/run') return answer({ phase: 'done' });
  if (url.endsWith('/review')) return answer({ version: 2 });
  if (url.endsWith('/case')) return answer({});
  return answer(shipment());
}

before(async () => {
  if (!chromium) return;
  await x.setup();
  flat = x.tenancy();
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'x-user-email': x.me.email, 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' } });
  await context.route('**/properties/**', (r) => r.continue({ url: r.request().url().replace('/properties', '') }));
  await context.route('**/dispatch/api/**', dispatch);
  await context.clock.setFixedTime(new Date()); // the fixture's fixed day, which this process has: the browser would take the real one
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
});
after(async () => { if (!chromium) return; await browser?.close(); await x.teardown(); });

const at = (path) => page.goto(`${x.fx.t.base}/properties${path}`);
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const status = () => store.rowOf('MA-0001').status;
const until = async (want) => { for (let i = 0; i < 100 && status() !== want; i += 1) await page.waitForTimeout(100); assert.equal(status(), want); };

test('Vorschlag anlegen, prüfen und verschicken: genau ein Versand', { skip }, async () => {
  await at('/rent-adjustments');
  await page.getByRole('link', { name: 'Erika Mustermann' }).first().click();
  await click('Vorschlag anlegen');
  await page.getByRole('button', { name: 'Prüfen und verschicken' }).click();
  await page.getByText('Vor dem ersten Schreiben dieser Art rechtlich gegenlesen lassen.').waitFor();
  assert.equal(status(), 'proposed', 'Ansehen allein gibt nichts frei');
  await click('Freigeben und weiter zum Versand');
  await click('Verbindlich versenden');
  await until('sent');
  assert.equal(sends.length, 1);
});

test('Zwei Mieter, die zweite E-Mail unklar: bleibt freigegeben; geänderter Text steht offen da', { skip }, async () => {
  const two = x.tenancy();
  const second = store.propose(two.number, { type: 'comparable' }, x.me).number;
  partial = true;
  await at(`/rent-adjustments/${second}?modal=send`);
  await click('Freigeben und weiter zum Versand');
  const dialog = page.locator('.bh-modal[open]');
  await dialog.getByText('Der Text wurde in BH Versand geändert').waitFor();
  assert.equal(await dialog.locator('details.pr-more[open]').count(), 1);
  await dialog.getByRole('button', { name: 'Verbindlich versenden' }).click();
  await page.getByText('Noch nicht vollständig versendet', { exact: false }).first().waitFor();
  await page.getByRole('link', { name: 'In BH Versand klären' }).waitFor();
  assert.equal(store.rowOf(second).status, 'checked');
  partial = false; sends.length = 1;
});

test('Zugang und Zustimmung: die Folge steht vor dem Klick', { skip }, async () => {
  await at('/rent-adjustments/MA-0001');
  await click('Zugang eintragen');
  const dialog = page.locator('.bh-modal[open]');
  await dialog.getByText(/Zustimmungsfrist bis \d{2}\.\d{2}\.2027/).waitFor();
  await dialog.getByRole('button', { name: 'Zugang eintragen' }).click();
  await until('delivered');
  const choose = async () => { await dialog.locator('[data-select="outcome"] button, [data-select="outcome"] [role="combobox"]').first().click(); await page.getByRole('option', { name: 'Stimmt ganz zu' }).click(); };
  await click('Antwort eintragen');
  await dialog.getByRole('button', { name: 'Antwort eintragen' }).click();
  await dialog.getByText('Der Mieter: bitte wählen').waitFor();
  await choose();
  await dialog.getByText(/Die neue Miete wird ab 01\.03\.2027 angelegt: 840,00/).waitFor();
  await page.goBack();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(status(), 'delivered');
  await click('Antwort eintragen');
  await choose();
  await dialog.getByRole('button', { name: 'Antwort eintragen' }).click();
  await until('consented');
  await page.getByRole('button', { name: 'Rückgängig machen' }).waitFor();
  // closing the dialog steps back in the history: only then the next address may be opened
  await page.waitForURL(/\/MA-0001$/);
});

test('Mietentwicklung am Mietverhältnis; Werte nur über den Stift', { skip }, async () => {
  await at(`/agreements/${flat.number}`);
  await page.locator('[data-block="development"]').getByRole('link', { name: /MA-0001/ }).waitFor();
  await at('/rent-adjustments/values');
  await page.getByRole('link', { name: /bearbeiten/ }).first().click();
  const dialog = page.locator('.bh-modal[open]');
  await dialog.locator('input[name="per_sqm"]').fill('10,50');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText(/10,50\s€ je m²/).waitFor();
  assert.deepEqual(errors, []);
});

test('Ort ohne Regeln: „Regeln eintragen“ mit dem Ort, Pflichtfundstelle, ändern mit dem Stift, archivieren', { skip }, async () => {
  const lone = x.tenancy({ city: 'Beispielort Nord' });
  await at(`/rent-adjustments/${lone.number}/comparable`);
  await page.getByText('Regeln für Beispielort Nord fehlen').first().waitFor();
  await page.getByRole('link', { name: 'Regeln eintragen' }).click();
  const dialog = page.locator('.bh-modal[open]');
  assert.equal(await dialog.locator('input[name="place"]').inputValue(), 'Beispielort Nord');
  const pick = async (field, option) => { await dialog.locator(`[data-select="${field}"] button, [data-select="${field}"] [role="combobox"]`).first().click(); await page.getByRole('option', { name: option }).click(); };
  await pick('rule', 'Kappungsgrenze in drei Jahren');
  assert.deepEqual([await dialog.locator('[data-field="cap"]').isVisible(), await dialog.locator('[data-field="edition"]').isVisible()], [true, false]);
  await pick('cap', '15 % (abgesenkt)');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await dialog.getByText('Fundstelle: fehlt').waitFor();
  await dialog.locator('input[name="source"]').fill('Verordnung, § 1');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  // back at the calculation, which still lacks the rent table
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('link', { name: 'Regeln eintragen' }).waitFor();
  assert.match(page.url(), /\/comparable$/);
  await at('/rent-adjustments/values');
  await page.getByText('Beispielort Nord, Kappungsgrenze in drei Jahren: 15 %').waitFor();
  await page.getByRole('link', { name: 'Beispielort Nord, Kappungsgrenze in drei Jahren bearbeiten' }).click();
  await dialog.locator('input[name="source"]').fill('Verordnung, § 2');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Verordnung, § 2', { exact: false }).waitFor();
  await page.getByRole('link', { name: 'Beispielort Nord, Kappungsgrenze in drei Jahren bearbeiten' }).click();
  await dialog.getByText('Verlauf').click();
  await dialog.getByText('Fundstelle: Verordnung, § 1 → Verordnung, § 2', { exact: false }).waitFor();
  await dialog.getByRole('link', { name: 'Archivieren' }).click();
  await dialog.getByText('Ohne Nachfolger werden neue Vorschläge gesperrt').waitFor();
  await dialog.getByRole('button', { name: 'Archivieren' }).click();
  await dialog.waitFor({ state: 'detached' });
  // the confirmation closes, the archived rule's dialog does not come back and the row is gone
  await page.waitForURL(/\/values$/);
  await page.locator('#page-host').getByText('Beispielort Nord, Kappungsgrenze').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.bh-modal[open]').count(), 0);
  assert.deepEqual(errors, []);
});
