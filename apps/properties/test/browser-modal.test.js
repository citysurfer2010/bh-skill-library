'use strict';
/** Browser: the statement dialog and its address: click, link, reload, back, close, arrows, copy, a question on top, phone. Needs Playwright. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./browser-stubs'); // contacts with an address for e-mail, as the preview needs them
const { skip, me, errors, visit, overflow, more, base } = require('./browser-app');

const last = new Date().getFullYear() - 1;
let filled = false;
function fill() {
  if (filled) return;
  require('./seed').more(me);
  const r = require('../lib/records');
  const s = r.list('cost_statement', { unit: 'U-0001' }).items[0];
  r.update('cost_statement', s.number, { status: 'complete', version: s.version }, me);
  filled = true;
}
const modal = (page) => page.locator('dialog.bh-rm');
const gone = (page) => modal(page).waitFor({ state: 'detached' });
const path = (page) => new URL(page.url()).pathname + new URL(page.url()).search;
const rows = (page) => page.locator('.bhdt tbody tr a');
const openRow = async (page, name) => { await rows(page).filter({ hasText: name }).first().click(); await modal(page).locator('.pr-calc').waitFor(); };

test('Klick in der Liste öffnet das Modal darüber; Zurück und Schließen führen zur Liste mit Suche und Jahr', { skip }, async () => {
  fill();
  const list = `/properties/statements?q=Erika&year=${last}`;
  const page = await visit(`/statements?q=Erika&year=${last}`, 1440, 900);
  await openRow(page, 'Erika');
  assert.equal(path(page), `/properties/statements/RA-0001/${last}`);
  assert.equal(await page.locator('.bh-sd-panel').count(), 0, 'no side panel');
  assert.equal(await modal(page).evaluate((d) => d.matches(':modal')), true);
  const box = await modal(page).boundingBox();
  assert.ok(box.width <= 1100 && box.width > 1000 && Math.abs(box.height - 810) < 2, JSON.stringify(box));
  assert.equal(await page.locator('#bh-rm-title').textContent(), 'Erika Mustermann, Max Beispiel');
  assert.match(await page.locator('.pr-nk-result').textContent(), /^(Nachzahlung|Guthaben des Mieters) [\d.]+,\d\d\s€$/);
  await page.goBack();
  await gone(page);
  assert.equal(path(page), list);
  assert.equal(await page.locator('.bhlp-search input').inputValue(), 'Erika');
  for (const close of [() => modal(page).getByRole('button', { name: 'Schließen' }).last().click(), () => page.keyboard.press('Escape'), () => page.mouse.click(10, 450)]) {
    await openRow(page, 'Erika');
    await close();
    await gone(page);
    assert.equal(path(page), list);
  }
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Link: Liste des Jahres mit dem Modal, auch nach Neuladen; Schließen bleibt in der App; Unbekanntes wird gesagt', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  await modal(page).locator('.pr-calc').waitFor();
  await rows(page).first().waitFor();
  await page.reload();
  await modal(page).locator('.pr-calc').waitFor();
  assert.equal(path(page), `/properties/statements/RA-0001/${last}`);
  await page.getByRole('button', { name: 'Als Entwurf speichern' }).click();
  await page.getByRole('button', { name: 'Abrechnung freigeben' }).waitFor();
  assert.match(path(page), /^\/properties\/statements\/NK-\d{4}$/, 'the saved statement has its own address');
  const own = path(page);
  await page.reload();
  await page.getByRole('button', { name: 'Abrechnung freigeben' }).waitFor();
  assert.equal(path(page), own);
  await page.goto(`${base()}/properties/statements/RA-0001/${last}`);
  await page.getByRole('button', { name: 'Abrechnung freigeben' }).waitFor();
  assert.equal(path(page), own, 'the address of the year leads to the statement');
  await page.keyboard.press('Escape');
  await gone(page);
  assert.equal(path(page), `/properties/statements?year=${last}`);
  for (const url of ['/statements/NK-9999', `/statements/RA-9999/${last}`]) {
    await page.goto(`${base()}/properties${url}`);
    await modal(page).getByText('Diese Abrechnung gibt es nicht').waitFor();
    await modal(page).getByRole('button', { name: 'Schließen' }).last().click();
    await gone(page);
  }
  await page.context().close();
});

test('alte Adresse und die Jahre am Mietverhältnis öffnen dasselbe Modal', { skip }, async () => {
  fill();
  const page = await visit('/units', 1440, 900);
  // a shared link of an earlier version: the server forwards for good, the page opens the dialog. Playwright does not route
  // the request that follows a redirect (the test strips the prefix there), so the answer is checked and followed by hand.
  await page.route('**/properties/ra/**', async (route) => {
    const answer = await route.fetch({ url: route.request().url().replace('/properties', ''), maxRedirects: 0 });
    assert.equal(answer.status(), 301);
    await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(answer.headers().location)})</script>` });
  });
  await page.goto(`${base()}/properties/ra/RA-0001?tab=costs&year=${last - 1}`);
  await modal(page).locator('.pr-calc').waitFor();
  assert.equal(path(page), `/properties/statements/RA-0001/${last - 1}`);
  for (const url of ['/agreements/RA-0001?tab=costs', '/units/U-0001?tab=costs']) {
    await page.goto(`${base()}/properties${url}`);
    await page.locator(`[data-block="years RA-0001"] a[href="/properties/statements/RA-0001/${last - 1}"]`).click();
    await modal(page).locator('.pr-calc').waitFor();
    assert.equal(await page.locator('.bh-sd-panel').count(), 1, 'the record stays behind');
    await page.keyboard.press('Escape');
    await gone(page);
    assert.equal(path(page), `/properties${url}`);
    assert.equal(await page.locator('.bh-sd-panel').count(), 1);
  }
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('Pfeile gehen durch die Liste, Zurück schließt danach trotzdem; „Link kopieren“ kopiert die Adresse', { skip }, async () => {
  fill();
  const page = await visit(`/statements?year=${last}`, 1440, 900);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await rows(page).first().waitFor();
  const count = await rows(page).count();
  assert.ok(count >= 3);
  await rows(page).first().click();
  const pos = page.locator('.bh-rm-pos', { hasText: `1 von ${count}` });
  await pos.waitFor();
  const first = path(page);
  assert.equal(await page.getByRole('button', { name: 'Vorherige Abrechnung' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Nächste Abrechnung' }).click();
  await page.locator('.bh-rm-pos', { hasText: `2 von ${count}` }).waitFor();
  await modal(page).locator('.pr-calc').waitFor();
  assert.notEqual(path(page), first);
  await page.getByRole('button', { name: 'Link kopieren' }).click();
  await modal(page).locator('.toast', { hasText: 'Link kopiert' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), page.url());
  await page.getByRole('button', { name: 'Vorherige Abrechnung' }).click();
  await page.locator('.bh-rm-pos', { hasText: `1 von ${count}` }).waitFor();
  await page.goBack();
  await gone(page);
  assert.equal(path(page), `/properties/statements?year=${last}`);
  await page.context().close();
});

test('die Rückfrage liegt über dem Modal und schließt nur sich; der Fokus bleibt im Modal', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last}`, 1440, 900);
  const release = page.getByRole('button', { name: 'Abrechnung freigeben' });
  await release.click();
  const small = page.locator('dialog.bh-modal[open]');
  await small.waitFor();
  await page.keyboard.press('Escape');
  await small.waitFor({ state: 'detached' });
  assert.equal(await modal(page).count(), 1, 'the statement dialog stays');
  assert.equal(await release.evaluate((b) => b === document.activeElement), true, 'focus is back on the button');
  assert.equal(await page.locator('.pr-nk-card .bh-btn-primary').count(), 1, 'exactly one main button');
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('dialog.bh-rm')), true, `Tab ${i}`);
  }
  await release.click();
  await small.locator('[type="submit"]').click(); // the scheduled advances have to be confirmed
  await small.getByRole('alert').waitFor();
  await small.locator('input[name="scheduled"]').check();
  if (await small.locator('input[name="co2"]').count()) await small.locator('input[name="co2"]').check();
  await small.locator('[type="submit"]').click();
  await small.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Brief prüfen und freigeben' }).waitFor();
  assert.equal(await page.locator('.pr-nk-card .bh-btn-primary').count(), 1);
  assert.equal(await page.locator('[aria-current="step"]').textContent(), '2. Brief freigeben');
  await page.context().close();
});

test('schon der gespeicherte Entwurf hat die Vorschau mit Text, ohne Brief-Freigabe; mehr als zwei Hinweise sind eingeklappt', { skip }, async () => {
  fill();
  const page = await visit(`/statements/RA-0001/${last - 1}`, 1440, 900);
  await modal(page).locator('.pr-calc').waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Vorschau' }).count(), 0, 'nothing saved, nothing to look at');
  await page.getByRole('button', { name: 'Als Entwurf speichern' }).click();
  await page.getByRole('tab', { name: 'Vorschau' }).click();
  await page.locator('[data-mail] strong').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Brief freigeben' }).count(), 0);
  assert.equal(await page.locator('.pr-nk-card .bh-btn-primary').count(), 1);
  await page.getByRole('link', { name: 'Entwurf ansehen (PDF)' }).waitFor();
  assert.ok(await page.locator('[data-mail] strong').first().evaluate((e) => Number(getComputedStyle(e).fontWeight) >= 600));
  assert.notEqual(await modal(page).evaluate((d) => d === document.activeElement && getComputedStyle(d).outlineStyle !== 'none'), true, 'no ring around the whole dialog');
  await page.getByRole('tab', { name: 'Abrechnung' }).click();
  const blocking = await page.locator('[data-result] .pr-hint.is-blocking:visible').count();
  const fold = page.locator('[data-hints]');
  if (await fold.count()) {
    assert.match(await fold.locator('summary').textContent(), /^\d+ Hinweise$/);
    assert.equal(await fold.locator('.pr-hint').first().isVisible(), false);
    await fold.locator('summary').click();
    await page.evaluate(() => PropStatementModal.refresh());
    assert.equal(await fold.getAttribute('open'), '', 'stays open when computed anew');
  }
  assert.equal(await page.locator('[data-result] .pr-hint.is-blocking:visible').count(), blocking);
  assert.ok(await fold.count(), 'the example has more than two hints');
  assert.deepEqual(errors, []);
  await page.context().close();
});

test('eine ersetzte Fassung nennt ihre Nachfolgerin und verlinkt sie', { skip }, async () => {
  fill();
  const u = require('../lib/utility');
  const first = u.preview('RA-0001', { year: last }).statement.number;
  const draft = u.saveDraft('RA-0001', { year: last, correct: 1, paid_override_cents: 100000 }, me).statement;
  const page = await visit(`/statements/${first}`, 1440, 900);
  await modal(page).getByText('Korrektur in Arbeit').waitFor();
  u.release(draft.number, { version: draft.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Beispielfall' }, me);
  await page.reload();
  await modal(page).getByText(`Ersetzt durch ${draft.number}`).waitFor();
  assert.equal(path(page), `/properties/statements/${first}`);
  assert.equal(await page.locator('.pr-nk-card .bh-btn-primary').count(), 0);
  await modal(page).locator('.pr-nk-card').getByRole('link', { name: draft.number }).click();
  await page.getByRole('button', { name: 'Brief prüfen und freigeben' }).waitFor();
  assert.equal(path(page), `/properties/statements/${draft.number}`);
  await more(page, 'Vorlagentext');
  await page.locator('dialog.bh-modal[open] textarea[name="email_body"]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await modal(page).count(), 1);
  assert.deepEqual(errors, []);
  await page.context().close();
});

for (const [width, height] of [[390, 844], [844, 390]]) {
  test(`Handy ${width}×${height}: bildschirmfüllend, nächster Schritt oben, 44 px, nichts läuft über`, { skip }, async () => {
    fill();
    const page = await visit(`/statements/RA-0001/${last - 2}`, width, height);
    await modal(page).locator('.pr-calc').waitFor();
    const box = await modal(page).boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height].map(Math.round), [0, 0, width, height]);
    const [side, main, foot] = await Promise.all(['.pr-nk-side', '.pr-nk-main', '.bh-rm-foot'].map((s) => page.locator(s).boundingBox()));
    assert.ok(side.y < main.y && Math.abs(side.width - width) < 2, 'one column, the next step first');
    assert.ok(Math.abs(foot.y + foot.height - height) < 2, 'the foot stays');
    await page.locator('.bh-rm-body').evaluate((b) => { b.scrollTop = b.scrollHeight; });
    assert.deepEqual(await page.locator('.bh-rm-foot').boundingBox(), foot);
    const small = await page.locator('dialog.bh-rm button, dialog.bh-rm a.bh-btn, dialog.bh-rm summary').evaluateAll((els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent || e.getAttribute('aria-label')));
    assert.deepEqual(small, []);
    assert.deepEqual(await overflow(page), []);
    assert.deepEqual(errors, []);
    await page.context().close();
  });
}
