'use strict';
/** In a real browser: several payments, "Zahlen" in the bar, a chosen contact keeps its own data, closing with an open payment. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');

const IBAN = 'DE02120300000000202051';
const orders = new Map([31, 32].map((id) => [id, { id, status: 'open', source: 'upload', payee: `Muster Sanitär ${id}`, iban: IBAN, amount_cents: id * 100, reference: 'R', invoice_no: 'R-1', qr_missing: [], paid_on: null, paid_from: 'Giro' }]));
orders.set(50, { id: 50, status: 'open', source: 'upload', payee: 'Muster Dach', iban: IBAN, amount_cents: 500, reference: 'R', invoice_no: 'R-5', qr_missing: [], paid_on: null, paid_from: 'Giro', paid_from_bank: 'Beispielbank', paid_from_iban: 'DE89370400440532013000', warnings: { last_iban: 'DE89370400440532013000' } });
const finance = (method, path, body) => {
  if (path.endsWith('/qr.svg')) return { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>' };
  if (path === '/payments/orders' && method === 'POST') { orders.set(40, { id: 40, status: 'open', source: 'case', qr_missing: [], paid_on: null, paid_from: 'Giro', invoice_no: '', ...body }); return orders.get(40); }
  const id = Number(/^\/payments\/orders\/(\d+)/.exec(path)?.[1]);
  if (id) return orders.get(id);
  return path === '/payments/suggestions' ? { payees: [{ payee: 'Muster Sanitär', iban: IBAN, booked_on: '2026-11-01' }], open: [] } : null;
};
let app; let several; let empty;
before(async () => {
  app = await start(finance);
  if (!app) return;
  several = await app.api('POST', '/api/cases', { type: 'payment', title: 'Zwei Rechnungen', assignee_kind: 'me', links: [{ kind: 'payment', ref: '31' }, { kind: 'payment', ref: '32' }] });
  empty = await app.api('POST', '/api/cases', { type: 'payment', title: 'Noch nichts', assignee_kind: 'me' });
});
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const open = async (number) => { const page = await app.page(390, 844); await page.go(`/c/${number}?from=list`); return page; };

run('several linked payments: one box each with its own "Zahlen"', async () => {
  const page = await open(several.number);
  await page.locator('[data-order="32"] [data-show-qr]').waitFor();
  assert.equal(await page.locator('[data-order] [data-show-qr]').count(), 2);
  assert.deepEqual(app.errors, []);
  await page.context().close();
});

run('a further payment next to a linked one is asked for; the private switch says where payments stay visible', async () => {
  const page = await open(several.number);
  await page.locator('[data-order="32"]').waitFor();
  await page.click('[data-r="details"] [data-edit-box]'); await page.getByText(/Zahlungen bleiben in BH Finanzen/).waitFor(); await page.click('[data-r="details"] [data-drop]');
  await page.getByRole('button', { name: 'Weitere Zahlung' }).click();
  await page.fill('dialog [name="payee_name"]', 'Neu Muster');
  await page.fill('dialog [name="iban"]', 'DE89370400440532013000');
  await page.fill('dialog [name="amount"]', '12,34');
  await page.getByRole('button', { name: 'Zur Freigabe' }).click();
  await page.getByText(/Zusätzlich zur offenen Zahlung über/).waitFor();
  await page.getByRole('button', { name: 'Ja, anlegen' }).click();
  await page.locator('[data-order="40"]').waitFor();
  assert.deepEqual(app.errors, []);
  await page.context().close();
});

run('closing with an open payment asks first; afterwards no "Zahlen" for a code', async () => {
  const page = await open(several.number);
  await page.locator('[data-order="31"]').waitFor();
  await page.click('[data-r="main"] [data-edit-box]'); await page.locator('.bh-sd-body [data-k="status"] .bhs__btn').click();
  await page.getByRole('option', { name: 'Erledigt' }).click(); await page.click('[data-r="main"] [type=submit]');
  await page.getByRole('button', { name: 'Ja, abschließen' }).click();
  await page.waitForTimeout(1200);
  assert.equal((await app.api('GET', `/api/cases/${several.number}`)).status, 'done');
  assert.equal(await page.locator('[data-show-qr]').count(), 0);
  await page.context().close();
});

run('the form opens with a booking filled in; a chosen contact is not overwritten by it', async () => {
  const page = await open(empty.number);
  await page.getByRole('button', { name: 'Zahlung vorbereiten' }).click();
  await page.locator('dialog [name="amount"]').waitFor();
  await page.getByText(/wie Buchung vom 01.11.2026/).waitFor();
  await page.context().close();
  const second = await open(empty.number);
  await second.route('**/payment/suggestions**', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
  await second.getByRole('button', { name: 'Zahlung vorbereiten' }).click();
  const contact = second.locator('dialog [data-p="payee"]');
  await contact.locator('.bhs__btn').click(); await second.getByRole('option', { name: 'Person 03' }).click();
  await second.waitForTimeout(3200);
  assert.equal(await second.inputValue('dialog [name="iban"]'), '');
  await second.getByRole('button', { name: 'Übernehmen' }).first().click();
  assert.equal(await second.inputValue('dialog [name="payee_name"]'), 'Muster Sanitär');
  assert.match(await contact.locator('.bhs__btn').textContent(), /Kein Kontakt/);
  assert.deepEqual(app.errors, []);
  await second.context().close();
});

run('one way to prepare a payment: no second button', async () => {
  const page = await open(empty.number);
  await page.getByRole('button', { name: 'Zahlung vorbereiten' }).waitFor();
  assert.equal(await page.locator('.bh-sd-panel button:visible', { hasText: /Zahlung (vorbereiten|anlegen)/ }).count(), 1);
  const repair = await app.api('POST', '/api/cases', { type: 'damage', title: 'Rohr', assignee_kind: 'me', checklist: false });
  await page.go(`/c/${repair.number}?from=list`);
  await page.getByRole('button', { name: 'Zahlung vorbereiten' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Zahlung anlegen' }).count(), 0);
  await page.context().close();
});

run('a changed IBAN: the check names the account and needs "IBAN telefonisch bestätigt"; phone title and share first', async () => {
  const c = await app.api('POST', '/api/cases', { type: 'payment', title: 'Neue IBAN', assignee_kind: 'me', links: [{ kind: 'payment', ref: '50' }] });
  const page = await open(c.number);
  await page.locator('[data-order="50"] [data-show-qr]').click();
  const dialog = page.locator('dialog');
  await dialog.getByText('Zahlen von').waitFor();
  assert.match(await dialog.innerText(), /Beispielbank · DE89 3704 0044 0532 0130 00/);
  await dialog.locator('[type="submit"]').click();
  await page.waitForTimeout(500);
  assert.equal(await dialog.locator('.cs-qr img').count(), 0);
  await page.getByLabel('IBAN telefonisch bestätigt').check();
  await dialog.locator('[type="submit"]').click();
  await dialog.locator('.cs-qr img').waitFor();
  assert.match(await dialog.locator('h2').innerText(), /In der Banking-App bezahlen/);
  assert.match(await dialog.locator('.bh-modal-body button:visible').first().innerText(), /QR-Code als Bild speichern oder teilen/);
  await page.setViewportSize({ width: 844, height: 390 });
  assert.ok(await dialog.locator('[type="submit"]').evaluate((b) => b.getBoundingClientRect().bottom <= window.innerHeight), 'the foot of the dialog stays in view');
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.locator('[type="submit"]').click();
  await page.locator('[data-order="50"] [data-paid]').click();
  const text = await dialog.innerText();
  for (const part of [/5,00 €/, /Muster Dach/, /Giro/]) assert.match(text, part);
  assert.deepEqual(app.errors, []);
  await page.context().close();
});

run('the list shows the due date in full next to the status', async () => {
  await app.api('POST', '/api/cases', { type: 'payment', title: 'Frist', assignee_kind: 'me', due_on: '2026-12-01' });
  const page = await app.page(1280, 800); await page.go('/list');
  const badge = page.locator('.bhdt td:not(.bhdt-first) .cs-due.is-overdue').first();
  await badge.waitFor();
  assert.ok(await badge.evaluate((x) => { const cell = x.closest('td'); return x.getBoundingClientRect().right <= window.innerWidth && cell.scrollWidth <= cell.clientWidth; }));
  await page.context().close();
});
