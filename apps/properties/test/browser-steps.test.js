'use strict';
/** Browser: the statement dialog as four steps: receipts and find, enclosures, release without a second dialog, ?letter=new. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skip, me, data, versand, errors, visit, shot, overflow, last, base } = require('./browser-stubs');
const { step, goto } = require('./browser-app');

let filled = false;
async function fill() {
  if (filled) return;
  await require('./receipt-fixtures').receipts(me, data, last);
  filled = true;
}
const where = (page) => new URL(page.url()).pathname + new URL(page.url()).search;
const current = (page) => page.locator('[data-steps] [aria-current="step"]').getAttribute('data-step');
const at = `/properties/statements/RA-0001/${last}`;
let number;

test('Stepper: gesperrte Schritte mit Grund, Beleg links, Betrag im Beleg zeigen, fremdes Dokument 404', { skip }, async () => {
  await fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  await page.locator('[data-receipt-pane="D000010"] canvas').first().waitFor();
  assert.equal(where(page), `${at}?step=check`);
  for (const key of ['attachments', 'approve', 'send']) assert.equal(await page.locator(`[data-step="${key}"]`).isDisabled(), true, key);
  assert.match(await page.locator('[data-step="approve"]').textContent(), /Erst den Entwurf speichern/);
  assert.equal(await page.locator('[data-back]').isVisible(), false);
  assert.equal(await page.locator('[data-main] button').count(), 1);
  assert.deepEqual(await page.locator('[data-doc-tabs] [data-tab]').allTextContents(), ['Hausgeldabrechnung', 'Grundsteuer', 'Kostenbelege', 'Brief'].filter((x) => x !== 'x'));
  await step(page, 'Als Entwurf speichern').click();
  await step(page, 'Weiter zu Anlagen').waitFor();
  number = /NK-\d+/.exec(where(page))[0];

  const sums = await page.locator('[data-sums="D000010"]').textContent();
  assert.match(sums, /In der Abrechnung\s1\.800,50\s€.*Ausgeblendet\s336,00\s€.*gesamt\s2\.136,50\s€/s);
  const line = (name) => page.locator('.pr-line', { hasText: name });
  assert.match(await line('Wasserversorgung').textContent(), /386,50\s€/);
  await line('Wasserversorgung').getByRole('button', { name: /^Im Beleg zeigen/ }).click();
  await line('Wasserversorgung').getByText('1 Fundstelle für 386,50 € markiert. Bitte mit dem Beleg vergleichen.').waitFor();
  await page.locator('[data-receipt-pane="D000010"] mark.is-current', { hasText: '386,50' }).waitFor();
  await shot(page, '1440-1-pruefen-fundstelle');
  await line('Hauswart').getByRole('button', { name: /^Im Beleg zeigen/ }).click();
  await line('Hauswart').getByText('Betrag im Beleg nicht als Text gefunden, bitte selbst nachsehen.').waitFor();
  await line('Schornsteinreinigung').getByRole('button', { name: /^Im Beleg zeigen/ }).click();
  await line('Schornsteinreinigung').getByText('2 Fundstellen für 48,00 € markiert', { exact: false }).waitFor();
  assert.equal(await page.locator('[data-doc-tabs] [aria-selected="true"]').textContent(), 'Kostenbelege');
  await page.locator('[data-tab="letter"]').click();
  await page.locator('[data-letter-pane] canvas').first().waitFor();

  const get = async (path) => (await page.request.get(`${base()}${path}`)).status();
  const span = `period_from=${last}-01-01&period_to=${last}-12-31`;
  assert.equal(await get(`/api/agreements/RA-0001/receipt.pdf?${span}&document=D000010`), 200);
  assert.equal(await get(`/api/agreements/RA-0001/receipt.pdf?${span}&document=D000099`), 404);
  assert.equal(await get(`/api/agreements/RA-0001/receipt.pdf?${span}`), 404);
  assert.equal(await get(`/api/agreements/RA-0001/receipt.pdf?period_from=${last - 3}-01-01&period_to=${last - 3}-12-31&document=D000010`), 404, 'another period');
  assert.deepEqual(await overflow(page), []);
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Anlagen zum Lesen, Ändern auf Klick; Freigeben ohne zweites Fenster; Schritte in der Adresse und mit „Zurück“', { skip }, async () => {
  await fill();
  // an older draft still has the owners' statement behind the letter; it is not proposed any more
  require('../lib/letter').setAttachments(number, { attachments: [{ document_ref: 'D000010', pages: '', label: `Hausgeld-Einzelabrechnung ${last}` }] }, me);
  const page = await visit(`/statements/${number}`, 1440, 900);
  let previews = 0;
  page.on('request', (r) => { if (r.url().includes('/letter-preview.pdf')) previews += 1; });
  await page.locator('[data-receipt-pane="D000010"] canvas').first().waitFor();
  await page.locator('[data-letter-pane] canvas').first().waitFor({ state: 'attached' });
  await step(page, 'Weiter zu Anlagen').click();
  assert.equal(where(page), `/properties/statements/${number}?step=attachments`);
  const pane = page.locator('[data-pane="attachments"]');
  assert.equal(await pane.locator('input:not([data-search])').count(), 0, 'nothing open to type in');
  await pane.locator('.pr-suggest', { hasText: 'Grundsteuerbescheid' }).getByRole('button', { name: 'Hinzufügen' }).click();
  await pane.getByText('1 Seite', { exact: true }).waitFor();
  await pane.getByText('Alle 2 Seiten').waitFor();
  await pane.getByText('Zeigt auch nicht umlagefähige Kosten.', { exact: false }).waitFor();
  await pane.locator('[data-total]', { hasText: /mit Anlagen \d+ Seiten/ }).waitFor();
  const names = () => pane.locator('.pr-att strong').allTextContents();
  const before = await names();
  await pane.locator('.pr-att').nth(1).getByRole('button', { name: 'Nach oben' }).click();
  await page.waitForFunction((first) => document.querySelector('.pr-att strong')?.textContent !== first, before[0]);
  assert.deepEqual(await names(), [...before].reverse());
  const card = pane.locator('.pr-att', { has: page.locator('[data-att="edit"], [data-edit]') }).and(pane.locator('[data-ref="D000010"]'));
  await card.getByRole('button', { name: 'Name und Seiten ändern' }).click();
  await card.getByLabel('Seiten').fill('1');
  await shot(page, '1440-2-anlage-aendern');
  assert.equal(await page.locator('[data-steps] [data-step="approve"]').isDisabled(), true);
  assert.equal(await step(page, 'Weiter zur Freigabe').isDisabled(), true);
  await card.getByRole('button', { name: 'Speichern' }).click();
  await pane.getByText('Seiten: 1', { exact: true }).waitFor();
  assert.equal(await pane.getByText('Bitte prüfen, dass die Anlagen keine Daten anderer Eigentümer zeigen.', { exact: false }).count(), 1);
  await page.locator('[data-doc-head]').getByText(/Entwurf, \d+ Seiten/).waitFor();
  await page.locator('[data-letter-pane] canvas').first().waitFor();
  await card.locator('[data-att="jump"]').click();
  await pane.locator('.pr-att.is-shown[data-ref="D000010"]').waitFor();
  await page.locator('[data-letter-pane] canvas').first().waitFor();
  await shot(page, '1440-2-anlagen');

  await step(page, 'Weiter zur Freigabe').click();
  const approve = page.locator('[data-pane="approve"]');
  await approve.getByText('Empfänger und Anschrift').waitFor();
  assert.match((await approve.textContent()).replace(/\s+/g, ' '), /Das steht im Brief.*Betrag *Guthaben des Mieters.*Anlagen.*Was passiert mit dem Guthaben\? *Auszahlung.*Das bestätigst du mit „Freigeben“.*CO2-Kosten *Du hast geprüft, dass der Anteil des Vermieters stimmt/);
  assert.equal(await approve.locator('input').count(), 0, 'nothing to tick');
  const reason = approve.locator('textarea[name="missing_reason"]');
  if (await reason.count()) {
    await step(page, 'Freigeben').click();
    await approve.getByText('Bitte den Grund angeben.').waitFor();
    await reason.fill('Heizung rechnet der Mieter selbst ab');
  }
  await page.locator('[data-letter-pane] canvas').first().waitFor();
  const loaded = await page.locator('[data-letter-pane] .bhdv').elementHandle();
  const before_ = previews;
  await page.goBack();
  await page.locator('[data-step="attachments"][aria-current="step"]').waitFor();
  await page.goForward();
  await page.locator('[data-step="approve"][aria-current="step"]').waitFor();
  assert.deepEqual([await loaded.evaluate((c) => c.isConnected), previews], [true, before_], 'the document stays loaded between the steps');
  if (await reason.count()) await reason.fill('Heizung rechnet der Mieter selbst ab');
  await step(page, 'Freigeben').click();
  await step(page, 'Jetzt verschicken').waitFor();
  assert.equal(await page.locator('.bh-modal').count(), 0, 'no second dialog');
  assert.equal(where(page), `/properties/statements/${number}?step=send`);
  assert.equal(require('../lib/letter').status(number).letter.revision, 1);
  assert.match(await page.locator('[data-steps] li').nth(2).getAttribute('class'), /is-done/);
  await page.locator('[data-mail]').waitFor();
  await shot(page, '1440-4-verschicken');
  await page.reload();
  await step(page, 'Jetzt verschicken').waitFor();
  assert.equal(await current(page), 'send');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('?letter=new: „Freigeben und in Sendung übernehmen“, nie versendet; scheitert die Übergabe, bleibt Schritt 4', { skip }, async () => {
  await fill();
  const letters = require('../lib/letter');
  await letters.handOver(number, {}, me);
  const shipment = data.shipments.at(-1);
  const page = await visit(`/statements/${number}?letter=new`, 1440, 900);
  const label = `Freigeben und in Sendung ${shipment.number} übernehmen`;
  await step(page, label).waitFor();
  assert.equal(await current(page), 'approve');
  await shot(page, '1440-3-freigeben-aus-versand');
  await page.route('**/api/statements/*/dispatch', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'BH Versand ist nicht erreichbar' }) }));
  await step(page, label).click();
  await page.getByText(`Freigegeben, aber nicht in die Sendung ${shipment.number} übernommen: BH Versand ist nicht erreichbar`).waitFor();
  assert.equal(await current(page), 'send');
  assert.equal(letters.status(number).letter.revision, 2);
  await page.unroute('**/api/statements/*/dispatch');
  await page.goto(`${base()}/properties/statements/${number}?letter=new`);
  await step(page, label).click();
  await page.waitForURL(`**/dispatch/s/${shipment.number}`);
  assert.equal(letters.status(number).letter.revision, 3);
  assert.equal(letters.status(number).letter.shipment, shipment.number);
  assert.equal(data.shipments.length, 1);
  assert.equal(versand.calls.filter(([p]) => p === '/send').length, 0);
  assert.deepEqual(errors, []);
  await page.context().close();
});

for (const [device, width, height] of [['390', 390, 844], ['844', 844, 390]]) {
  test(`Handy ${width}×${height}: Stepper kompakt, Inhalt zuerst, Dokument auf Knopf, Fußleiste verdeckt nichts`, { skip }, async () => {
    await fill();
    const page = await visit(`/statements/${number}?step=check`, width, height);
    await page.locator('.pr-line').first().waitFor();
    await page.getByText('Schritt 1 von 4: Berechnung prüfen').waitFor();
    const doc = page.locator('.pr-nk-doc');
    assert.equal(await doc.isVisible(), false);
    const fits = async () => {
      const work = await page.locator('.pr-nk-work').boundingBox(); const foot = await page.locator('.bh-rm-foot').boundingBox();
      assert.ok(work.y + work.height <= foot.y + 1 && foot.y + foot.height <= height + 1, JSON.stringify([work, foot]));
      assert.ok(work.height >= 150, `only ${work.height}px for the step`);
      assert.deepEqual(await overflow(page), []);
      const low = await page.locator('.bh-rm button, .bh-rm a.bh-btn, .bh-rm summary').evaluateAll((els) => els
        .filter((e) => e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('.bhdv') && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent || e.title));
      assert.deepEqual(low, [], 'every control at least 44 px');
    };
    await fits();
    await page.locator('[data-doc-open]').click();
    await doc.waitFor();
    await page.locator('[data-doc-close]').click();
    assert.equal(await doc.isVisible(), false);
    await page.locator('.pr-line', { hasText: 'Wasserversorgung' }).getByRole('button', { name: /^Im Beleg zeigen/ }).click();
    await page.locator('[data-doc-note]', { hasText: '1 Fundstelle' }).waitFor();
    await shot(page, `${device}-1-pruefen-fundstelle`);
    await page.locator('[data-doc-close]').click();
    for (const [key, name] of [['check', '1-pruefen'], ['attachments', '2-anlagen'], ['approve', '3-freigeben'], ['send', '4-verschicken']]) {
      await goto(page, key);
      if (key === 'approve') await page.locator('[data-pane="approve"] [data-letter-state]').waitFor();
      if (key === 'send') await page.locator('[data-mail]').waitFor();
      if (key === 'attachments') await page.getByText('1 Seite', { exact: true }).waitFor();
      await fits();
      await shot(page, `${device}-${name}`);
    }
    assert.deepEqual(errors, []);
    await page.context().close();
  });
}

test('Bilder je Schritt: 1440 und 1280, Entwurf vor der Freigabe', { skip }, async () => {
  await fill();
  const draft = require('../lib/utility');
  await require('../lib/records').create('cost_statement', { unit: 'U-0001', period_from: `${last - 1}-01-01`, period_to: `${last - 1}-12-31`, source: 'weg', status: 'complete', document_ref: 'D000010', children: { cost_item: [{ cost_type: 'water', amount_cents: 38650 }, { cost_type: 'caretaker', amount_cents: 29400 }] } }, me);
  const saved = draft.saveDraft('RA-0001', { year: last - 1 }, me).statement.number;
  for (const [device, width, height] of [['1440', 1440, 900], ['1280', 1280, 800]]) {
    const page = await visit(`/statements/${saved}`, width, height);
    await page.locator('[data-receipt-pane="D000010"] canvas').first().waitFor();
    for (const [key, name] of [['check', '1-pruefen'], ['attachments', '2-anlagen'], ['approve', '3-freigeben'], ['send', '4-vorschau']]) {
      await goto(page, key);
      if (key === 'approve') await page.getByText('Empfänger und Anschrift').waitFor();
      if (key === 'send') await page.locator('[data-mail]').waitFor();
      if (key !== 'check') await page.locator('[data-letter-pane] canvas').first().waitFor();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await overflow(page), []);
      await shot(page, `${device}-entwurf-${name}`);
    }
    await page.context().close();
  }
  assert.deepEqual(errors, []);
});
