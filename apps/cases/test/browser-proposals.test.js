'use strict';
/** Suggested cases on "Aktionen", as a person sees and decides them (invented data). Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');

let app; let n = 0;
const { SHOTS } = process.env;
before(async () => { app = await start(); if (app) await app.api('GET', '/api/me'); });
after(async () => { if (app) await app.close(); });

function suggest(over = {}) {
  const proposals = require('../lib/proposals'); const { getDb } = require('../lib/db');
  const id = proposals.add('erika@beispiel.de', { kind: 'new', type: 'insurance_claim', title: 'Verkehrsunfall 12.03.2025 – Kleinwagen', description: 'Auffahrunfall auf der Autobahn. Die Versicherung zahlt 500,00 €, die Werkstatt verlangt 200,00 € mehr.', next_step: 'Stellungnahme des Gutachters abwarten', due_on: '2099-01-11', reason: 'Schaden mit Schriftwechsel', ...over });
  n += 1;
  getDb().prepare("INSERT INTO case_mail_items (email, message_id, thread_id, state, sender, subject, at, created_at, proposal_id) VALUES ('erika@beispiel.de', ?, '', 'none', 'Kanzlei Muster <kanzlei@beispiel.de>', 'Verkehrsunfall vom 12.03.2025 (Unser Zeichen 1/26)', '2026-12-23T10:00:00Z', 'x', ?)").run(`m${n}`, id);
  getDb().prepare("INSERT INTO case_doc_items (email, number, title, sender, state, created_at, proposal_id) VALUES ('erika@beispiel.de', ?, 'Stellungnahme zum Schaden', 'Gutachter Muster', 'proposed', 'x', ?)").run(`D00000${n}`, id);
  return id;
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`${w} px: what it is about and where it comes from; "Anlegen" opens the finished case`, async (t) => {
    if (!app) { t.skip('no Playwright'); return; }
    await app.api('POST', '/api/cases', { title: 'Heizung prüfen', type: 'other', assignee_kind: 'me', next_step: 'Termin machen', due_on: '2099-01-01' });
    suggest(); const page = await app.page(w, h); await page.go('/actions');
    const row = page.locator('.cs-act', { hasText: 'Verkehrsunfall' }).filter({ has: page.locator('.cs-suggest-from') }); await row.waitFor();
    assert.ok(await page.getByRole('heading', { name: 'Neue Vorgänge vorgeschlagen' }).isVisible());
    assert.deepEqual(await row.locator('.cs-suggest-from a').allTextContents(), ['Kanzlei Muster: Verkehrsunfall vom 12.03.2025 (Unser Zeichen 1/26)', 'Gutachter Muster: Stellungnahme zum Schaden']);
    assert.ok(await fits(page));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/proposal-${w}.png` });
    await row.getByRole('button', { name: 'Anlegen' }).click();
    await page.locator('.cs-todo').waitFor(); assert.match(page.url(), /\/c\/V\d+\?from=actions/);
    await page.getByText('Stellungnahme des Gutachters abwarten').first().waitFor();
    await page.close(); assert.deepEqual(app.errors, []);
  });
}

test('"Nein" takes it off the list; "Zu vorhandenem Vorgang" asks which one', async (t) => {
  if (!app) { t.skip('no Playwright'); return; }
  await app.api('POST', '/api/cases', { title: 'Heizung prüfen', type: 'other', assignee_kind: 'me' }); suggest({ title: 'Werbung' }); suggest({ title: 'Noch ein Schaden' });
  const page = await app.page(); await page.go('/actions');
  await page.locator('.cs-act', { hasText: 'Werbung' }).getByRole('button', { name: 'Nein' }).click();
  await page.locator('.cs-act', { hasText: 'Werbung' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Rückgängig' }).click(); await page.locator('.cs-act', { hasText: 'Werbung' }).waitFor();
  await page.locator('.cs-act', { hasText: 'Noch ein Schaden' }).getByRole('button', { name: 'Zu vorhandenem Vorgang' }).click();
  const box = page.locator('dialog, .bh-modal').last(); await box.getByRole('button', { name: 'Zuordnen' }).click();
  await box.getByText('Bitte einen Vorgang wählen').waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/proposal-choose.png` });
  await box.locator('[data-suggest-case] button').first().click(); await page.getByRole('option', { name: /Heizung prüfen/ }).first().click();
  await box.getByRole('button', { name: 'Zuordnen' }).click();
  await page.waitForURL(/\/c\/V\d+/); await page.locator('.cs-todo').waitFor(); await page.getByText('D000004').or(page.getByText('Gutachter Muster: Stellungnahme zum Schaden')).first().waitFor();
  await page.close(); assert.deepEqual(app.errors, []);
});
