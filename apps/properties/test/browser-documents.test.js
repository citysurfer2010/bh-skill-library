'use strict';
/** Browser: "Dokument erstellen" at a tenancy, desktop and phone. Needs Playwright; Google is a stand-in. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./browser-stubs');
const { skip, me, errors, visit } = require('./browser-app');
const gateway = require('../lib/gateway');

test('Vorlage wählen, nur das Fehlende tippen, Link zum Dokument', { skip }, async () => {
  require('./seed').more(me); let filled = null;
  const list = (rows) => rows.map(([name, id, type]) => `• ${name}\n  id: ${id}\n  application/vnd.google-apps.${type} — x`).join('\n\n');
  gateway.setRpc(async (_e, _m, { name, arguments: a }) => {
    const out = (v) => ({ content: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] });
    if (name === 'google_drive_search') return out(a.query.startsWith('name =') ? list([['03_Vorlagen', 'o', 'folder']]) : a.query.includes('Erstellte') ? list([['Erstellte Dokumente', 'e', 'folder']]) : list([['Brief Kündigungsbestätigung', 't1', 'document']]));
    if (name === 'google_docs_templateFields') return out({ fields: ['Mieter_Name', 'Mieter_Anschrift', 'Auszug_am'] });
    if (name === 'google_drive_filing_target') return out({ code: 'not_found' });
    filled = a; return out({ id: 'neu', name: a.name, link: 'https://docs.google.com/neu', filled: 3 });
  });
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await visit('/agreements/RA-0001', w, h);
    await page.getByRole('button', { name: 'Dokument erstellen' }).click();
    const dialog = page.locator('dialog[open]').last();
    await dialog.locator('[data-template] button').click(); await page.getByRole('option', { name: 'Brief Kündigungsbestätigung' }).click();
    await dialog.locator('[name="Auszug_am"]').waitFor();
    assert.equal(await dialog.locator('[name="Mieter_Name"]').isVisible(), false, 'known values are folded away');
    await dialog.getByRole('button', { name: 'Erstellen', exact: true }).click();
    await dialog.getByText('Bitte ausfüllen: Auszug am').waitFor(); assert.equal(filled, null);
    await dialog.locator('[name="Auszug_am"]').fill('31.01.2027');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/doc-${w}.png` });
    await dialog.getByRole('button', { name: 'Erstellen', exact: true }).click();
    await page.getByText('Dokument erstellt').waitFor();
    assert.equal(filled.values.Auszug_am, '31.01.2027'); assert.match(filled.values.Mieter_Name, /Erika/); filled = null;
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.context().close();
  }
  gateway.setRpc(null); assert.deepEqual(errors, []);
});
