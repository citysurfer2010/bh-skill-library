'use strict';
/** In a real browser: saving keeps what is being typed, the right panel is updated, search, drag and small screens. Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');

let app; const made = {};
before(async () => {
  app = await start();
  if (!app) return;
  made.nka = await app.api('POST', '/api/cases', { type: 'utility_statement', title: 'Abrechnung A', topic: '2025', assignee_kind: 'me' });
  made.damage = await app.api('POST', '/api/cases', { type: 'damage', title: 'Schaden B', assignee_kind: 'me', checklist: false });
});
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const slow = (page, ms = 500) => page.route('**/api/cases/V*', async (route) => { if (route.request().method() === 'PATCH') await new Promise((r) => setTimeout(r, ms)); await route.continue(); });
const amount = '[id="cs-f-fields.heating_cost"]';

run('A1: typing while the last change is saved loses nothing', async () => {
  const page = await app.page(); await page.go(`/c/${made.nka.number}?from=board`);
  await slow(page);
  await page.fill('[data-comment] textarea', 'Entwurf bleibt');
  await page.fill('#cs-f-next_step', 'Belege holen'); await page.press('#cs-f-next_step', 'Tab');
  await page.click(amount); await page.keyboard.type('1234');
  await page.waitForTimeout(900);
  await page.keyboard.type(',56');
  assert.equal(await page.inputValue(amount), '1234,56');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(1500);
  assert.equal((await app.api('GET', `/api/cases/${made.nka.number}`)).fields.heating_cost, 123456);
  assert.equal(await page.inputValue('[data-comment] textarea'), 'Entwurf bleibt');
  assert.equal(await page.inputValue(amount), '1.234,56');
  await page.context().close();
});

run('A2: a late answer does not rename the other case that is open by now', async () => {
  const page = await app.page(); await page.go(`/c/${made.nka.number}?from=board`);
  await slow(page, 1200);
  await page.fill('#cs-f-title', 'Abrechnung A neu'); await page.press('#cs-f-title', 'Tab');
  await page.evaluate((n) => { history.pushState(null, '', `/cases/c/${n}?from=board`); dispatchEvent(new PopStateEvent('popstate')); }, made.damage.number);
  await page.waitForTimeout(2200);
  assert.equal(await page.textContent('#bh-sd-title'), 'Schaden B');
  assert.equal(await page.inputValue('#cs-f-title'), 'Schaden B');
  await page.context().close();
});

run('A4: dragging into a phase with several statuses asks which one', async () => {
  const page = await app.page(); await page.go('/board');
  await page.dragAndDrop('.cs-card:has-text("Schaden B")', '.cs-col[data-phase="waiting"]');
  await page.locator('dialog [data-phase-status]').waitFor();
  await page.context().close();
});

run('A6: a long contact list says so and is searched by the server', async () => {
  const page = await app.page(); await page.go(`/c/${made.nka.number}?from=board`);
  const box = '[data-pick="fields.tenant"]';
  await page.getByText('Die ersten 50 von 80').waitFor();
  await page.fill(`${box} input`, 'Person 77');
  await page.waitForTimeout(800);
  await page.click(`${box} .bhs__btn`); await page.getByRole('option', { name: 'Person 77' }).click();
  await page.waitForTimeout(800);
  assert.equal((await app.api('GET', `/api/cases/${made.nka.number}`)).fields.tenant.ref, 'C000077');
  await page.go(`/c/${made.nka.number}?from=board`);
  await page.getByText('Die ersten 50 von 80').waitFor();
  assert.match(await page.textContent(`${box} .bhs__btn`), /Person 77/);
  await page.context().close();
});

run('C: board columns stay at least 220 px wide, also next to the panel', async () => {
  const page = await app.page(1280, 800); await page.go(`/c/${made.nka.number}?from=board`);
  for (const w of await page.$$eval('.cs-col', (cols) => cols.map((c) => c.getBoundingClientRect().width))) assert.ok(w >= 220, `${w}`);
  await page.context().close();
});

run('C: phone: full width filters, pager in one line with 44 px, settings readable, status only once', async () => {
  const page = await app.page(390, 844); await page.go('/list');
  await page.click('.cs-filter-toggle');
  for (const w of await page.$$eval('.cs-filters .bhs__btn', (b) => b.map((x) => x.getBoundingClientRect().width))) assert.ok(w >= 340, `filter ${w}`);
  const pager = await page.$$eval('.bhdt-footer button', (b) => b.filter((x) => x.offsetParent).map((x) => ({ w: x.getBoundingClientRect().width, h: x.getBoundingClientRect().height })));
  assert.ok(pager.length >= 2);
  for (const b of pager) assert.ok(b.h >= 44 && b.h <= 48 && b.w >= 44, `${b.w}x${b.h}`);
  await page.go('/settings');
  const cell = await page.locator('.bhdt td.bhdt-first').first().evaluate((x) => x.getBoundingClientRect().width);
  assert.ok(cell >= 340, `settings column ${cell}`);
  assert.ok(await page.getByText('Offen, In Arbeit').first().isVisible());
  await page.go('/mine');
  assert.equal(await page.locator('.cs-card .cs-card-state').first().isVisible(), false);
  await page.context().close();
});

run('C: the filter bar keeps a distance to the lines around it', async () => {
  const page = await app.page(1280, 800); await page.go('/list');
  const gap = await page.evaluate(() => {
    const bar = document.querySelector('.bhlp-toolbar').getBoundingClientRect();
    const all = [...document.querySelectorAll('.cs-filters > *')].map((x) => x.getBoundingClientRect());
    return Math.min(...all.map((r) => r.top - bar.top), ...all.map((r) => bar.bottom - r.bottom));
  });
  assert.ok(gap >= 6, `${gap}`);
  assert.deepEqual(app.errors, []);
  await page.context().close();
});

const tenantOf = async () => (await app.api('GET', `/api/cases/${made.nka.number}`)).fields.tenant?.ref;
const openNka = async () => { const page = await app.page(); await page.go(`/c/${made.nka.number}?from=board`); return page; };
const setTenant = async (ref, label) => {
  const c = await app.api('GET', `/api/cases/${made.nka.number}`);
  await app.api('PATCH', `/api/cases/${c.number}`, { version: c.version, fields: { tenant: { ref, label } } });
};

run('N1: choosing the current contact again changes nothing, also outside the first 50 or without the contacts app', async () => {
  for (const down of [false, true]) {
    await setTenant('C000077', 'Person 77');
    app.otherApps.down = down;
    const page = await openNka();
    await page.click('[data-pick="fields.tenant"] .bhs__btn');
    await page.getByRole('option', { name: 'Person 77' }).click();
    await page.waitForTimeout(800);
    assert.equal(await tenantOf(), 'C000077', `down ${down}`);
    app.otherApps.down = false;
    await page.context().close();
  }
});

run('N5: Escape in a dialog leaves the panel open', async () => {
  const page = await openNka();
  await page.click('[data-proof="0"]');
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.bh-sd-panel').count(), 1);
  await page.context().close();
});

run('N7: leaving the name dialog brings back the old choice', async () => {
  const page = await openNka();
  const who = '[data-pick="who"] .bhs__btn';
  const before = await page.textContent(who);
  await page.click(who); await page.getByRole('option', { name: /^Extern/ }).click();
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  assert.equal(await page.textContent(who), before);
  await page.context().close();
});

run('N8: the proof dialog accepts the document it shows', async () => {
  const c = await app.api('GET', `/api/cases/${made.nka.number}`);
  await app.api('PUT', `/api/cases/${c.number}/documents`, { item: c.documents[0].item, kind: 'document', ref: 'D000009', label: 'Beleg neun' });
  const page = await openNka();
  await page.click('[data-proof="0"]');
  await page.locator('dialog[open]').getByRole('button', { name: 'Verknüpfen' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal((await app.api('GET', `/api/cases/${c.number}`)).documents[0].ref, 'D000009');
  await page.context().close();
});

run('N9 and N4: wrong input is marked as invalid; the filter is called "Alle Personen"', async () => {
  const page = await openNka();
  await page.fill('#cs-f-due_on', 'morgen'); await page.press('#cs-f-due_on', 'Tab');
  assert.equal(await page.getAttribute('#cs-f-due_on', 'aria-invalid'), 'true');
  await page.go('/list');
  assert.match(await page.textContent('[data-filter="who"]'), /Alle Personen/);
  await page.context().close();
});

run('E-Mails am Vorgang: Notiz und Vorschlag, „Zuordnen“ schreibt die interne Notiz, Schalter für das eigene Postfach', async () => {
  const { getDb } = require('../lib/db'); const gateway = require('../lib/gateway');
  gateway.setRpc(async () => ({ content: [{ type: 'text', text: 'Keine Nachrichten gefunden.' }] }));
  const c = await app.api('POST', '/api/cases', { title: 'Stellplatz klären', type: 'other', assignee_kind: 'me' });
  const id = getDb().prepare('SELECT id FROM cases WHERE number = ?').get(c.number).id;
  getDb().prepare("INSERT INTO case_mail_items (email, message_id, case_id, state, sender, subject, at, summary, todo, created_at) VALUES ('erika@beispiel.de', 'mm1', ?, 'suggested', 'verwaltung@beispiel.de', 'Einstellplatz', '2026-12-23T09:00:00.000Z', 'Die Versammlung hat einen Platz zugewiesen.', 'Protokoll anfordern', '2026-12-23T09:00:00.000Z')").run(id);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await app.page(w, h); await page.go(`/c/${c.number}`);
    const box = page.locator('[data-r="mails"]'); await box.getByText('Gehört diese E-Mail zu diesem Vorgang?').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out');
    await box.scrollIntoViewIfNeeded();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/case-mail-${w}.png` });
    if (w === 390) {
      await box.getByRole('button', { name: 'Zuordnen' }).click();
      await page.locator('.cs-event.is-comment', { hasText: 'Zu tun: Protokoll anfordern' }).waitFor();
      await box.locator('[data-intake]').check();
      await page.getByText('Gespeichert').first().waitFor();
      assert.equal((await app.api('GET', `/api/cases/${c.number}/mails`)).intake, true);
      if (process.env.SHOTS) { await page.locator('.cs-event.is-comment').first().scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/case-note-${w}.png` }); }
    }
    await page.context().close();
  }
  gateway.setRpc(null);
});

run('Aktionen: sehen, E-Mail prüfen und senden, abhaken; der Vorgang ist ein Modal mit eigener Adresse', async () => {
  const gateway = require('../lib/gateway'); let sentBody = ''; let failing = false; const drafts = { r1: { to: 'verkauf@beispiel.de', cc: '', bcc: '', subject: 'Stellplatz', html: true, body: '<p>Guten Tag,</p><p>bitte <strong>bis 28.12.2026</strong> antworten:</p><p><strong>1. Rechtliche Sicherung</strong></p><ul><li>Wie wird das Recht dauerhaft gesichert?</li><li>Bis wann erfolgt die Eintragung und wer trägt die Kosten?</li></ul><p>Folgende Erklärung brauchen wir unterschrieben zurück:</p><blockquote>„Die Verkäuferin verzichtet bis zum 31.12.2027 auf die Einrede der Verjährung.“</blockquote><p>Mit freundlichen Grüßen<br>Erika Mustermann</p><br><span class="gmail_signature_prefix">-- </span><div class="gmail_signature">Erika</div>', attachments: [] } };
  gateway.setRpc(async (_e, _m, { name, arguments: a }) => { const d = drafts[a.draftId]; if (name.endsWith('updateDraft')) d.body = a.body; if (failing && name.endsWith('sendDraft')) { await new Promise((r) => setTimeout(r, 400)); return { isError: true, content: [{ type: 'text', text: 'gmail.sendDraft Fehler 500' }] }; } if (name.endsWith('sendDraft')) { sentBody = d.body; delete drafts.r1; } return { content: [{ type: 'text', text: name.endsWith('getDraft') ? JSON.stringify(d) : 'Keine Nachrichten gefunden.' }] }; });
  const c = await app.api('POST', '/api/cases', { title: 'Stellplatz sichern', type: 'legal', assignee_kind: 'me', due_on: '2020-01-01' });
  const add = (body) => app.api('POST', `/api/cases/${c.number}/tasks`, body);
  await add({ kind: 'mail', draft_id: 'r1', title: 'E-Mail an den Verkäufer senden', detail: 'Bittet um den unterschriebenen Verzicht auf die Verjährung.' });
  await add({ title: 'Anwalt anrufen', detail: 'Kaufvertrag und Schreiben mitschicken.' });
  const shot = async (page, name) => { if (process.env.SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const page = await app.page(w, h); await page.go('/');
    await page.getByRole('heading', { name: 'Aktionen' }).waitFor(); await page.getByText('Anwalt anrufen').waitFor(); assert.ok(await fits(page)); await shot(page, `actions-${w}`);
    await page.locator('.cs-task a', { hasText: 'Stellplatz sichern' }).first().click();
    await page.locator('.cs-todo').waitFor(); assert.match(page.url(), /\/c\/V\d+\?from=actions/); await page.waitForTimeout(400); await shot(page, `case-modal-${w}`);
    const box = await page.locator('.bh-sd-panel').boundingBox();
    if (w === 1440) { assert.ok(box.x > 100 && box.width > 1000, 'in the middle'); assert.equal(await page.evaluate(() => document.getElementById('page-host').closest('[inert]') !== null), true); }
    await page.locator('.cs-todo').getByRole('button', { name: 'Ansehen und senden' }).click();
    await page.locator('dialog .cs-editor-text strong', { hasText: 'bis 28.12.2026' }).waitFor(); assert.match(page.url(), /task=\d+/); assert.doesNotMatch(await page.innerText('.cs-editor-text'), /\*\*/); assert.ok(await page.locator('.cs-editor').evaluate((x) => x.scrollWidth <= x.clientWidth + 1)); await shot(page, `case-mail-send-${w}`);
    if (w === 390) { await page.goto(page.url(), { waitUntil: 'networkidle' }); await page.locator('dialog .cs-editor-text').waitFor(); await page.waitForTimeout(100); assert.equal(await page.locator('dialog').evaluate((d) => d.scrollTop), 0, 'the title is in sight');
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await shot(page, 'case-mail-send-dark-390'); await page.context().close(); continue; }
    // change it: bold by button, leaving asks once, Enter in a line does not send
    const text = page.locator('.cs-editor-text'); await text.click(); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.getByRole('button', { name: 'Fett' }).click();
    assert.equal(await page.getByRole('button', { name: 'Fett' }).getAttribute('aria-pressed'), 'true'); await page.keyboard.type('Nachtrag'); await shot(page, 'case-mail-edit-1440');
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click(); await page.getByRole('button', { name: 'Verwerfen' }).waitFor(); assert.ok(await page.getByText('gehen die Änderungen verloren').isVisible()); assert.equal(await page.getByRole('button', { name: 'Jetzt senden' }).isVisible(), false); await shot(page, 'case-mail-discard-1440');
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('Escape'); // odd: back in the text, never closed
    await page.getByRole('button', { name: 'Jetzt senden' }).waitFor(); assert.match(await text.innerText(), /Nachtrag/);
    await page.locator('#cs-t-subject').press('Enter'); await text.click(); await page.keyboard.press('Control+End'); await page.keyboard.type('.'); await page.getByRole('button', { name: 'Abbrechen', exact: true }).waitFor(); assert.ok(drafts.r1);
    failing = true; await page.getByRole('button', { name: 'Jetzt senden' }).click(); await page.waitForTimeout(100); for (let i = 0; i < 4; i += 1) await page.keyboard.press('Escape'); assert.equal(await page.locator('dialog').count(), 1, 'stays while it sends');
    const problem = page.locator('.bh-modal-error'); await problem.waitFor(); assert.match(await problem.innerText(), /nicht gesendet/); await shot(page, 'case-mail-error-1440'); failing = false;
    await page.getByRole('button', { name: 'Jetzt senden' }).click(); await page.locator('.cs-event', { hasText: 'E-Mail gesendet an verkauf@beispiel.de' }).waitFor();
    assert.match(sentBody, /<(b|strong)>Nachtrag\.?<\/(b|strong)>/); assert.match(sentBody, /gmail_signature/);
    assert.equal(drafts.r1, undefined); assert.doesNotMatch(page.url(), /task=/);
    await page.keyboard.press('Escape'); await page.locator('.bh-sd-panel').waitFor({ state: 'detached' }); assert.match(page.url(), /\/actions$/);
    assert.equal(await page.evaluate(() => !!document.querySelector('[inert], .cs-shade')), false);
    const lawyer = page.locator('.cs-task', { hasText: 'Anwalt anrufen' });
    await lawyer.getByRole('button', { name: 'Erledigt' }).click(); await shot(page, 'action-undo-1440'); await page.getByRole('button', { name: 'Rückgängig' }).click(); await lawyer.waitFor();
    await lawyer.getByRole('button', { name: 'Erledigt' }).click(); await lawyer.waitFor({ state: 'detached' });
    await page.locator('.cs-task', { hasText: 'Nächsten Schritt festlegen' }).filter({ hasText: 'Stellplatz sichern' }).getByRole('button', { name: 'Festlegen' }).click();
    await page.fill('#cs-a-what', 'Antwort abwarten'); await page.fill('#cs-a-due', '28.12.2099'); await page.getByRole('button', { name: 'Speichern' }).click();
    await page.locator('.cs-task', { hasText: 'Antwort abwarten' }).getByText('28.12.2099').waitFor();
    await page.locator('.cs-task', { hasText: 'Antwort abwarten' }).getByRole('button', { name: 'Nicht machen' }).click();
    await page.fill('#cs-a-why', 'Der Verkäufer hat schon angerufen.'); await shot(page, 'action-skip-1440'); await page.locator('dialog').getByRole('button', { name: 'Nicht machen' }).click();
    await page.locator('.cs-task', { hasText: 'Antwort abwarten' }).waitFor({ state: 'detached' });
    await page.go(`/c/${c.number}`); await page.locator('.cs-todo summary').click(); await page.getByText('Nicht gemacht am').first().waitFor(); await shot(page, 'action-done-1440');
    await page.context().close();
  }
  gateway.setRpc(null);
});

run('Verknüpfungen: kompakt, entfernen mit Rückgängig, hinzufügen über ein Suchfeld', async () => {
  const c = await app.api('POST', '/api/cases', { title: 'Mit Unterlagen', type: 'other', assignee_kind: 'me', links: [
    { kind: 'mail', url: 'https://mail.beispiel.de/1', label: 'Frau Beispiel, 22.10.2026: Antwort zur Frage nach dem neuen Stellplatz' }, { kind: 'drive_file', url: 'https://drive.beispiel.de/1', label: 'Kaufvertrag' }, { kind: 'unit', ref: 'Musterstraße 3a WE 27', label: 'Musterstraße 3a, WE 27, WE 27' }] });
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const page = await app.page(w, h); await page.go(`/c/${c.number}`); const rows = page.locator('.cs-link'); await rows.nth(2).waitFor();
    assert.match(await rows.first().innerText(), /^Musterstraße 3a, WE 27\s+Wohnung$/);
    const shot = async (name) => { if (process.env.SHOTS) { await page.locator('[data-link-open]').scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}.png` }); } };
    await shot('links');
    await page.getByRole('button', { name: 'Drive-Datei Kaufvertrag entfernen' }).click(); await page.getByRole('button', { name: 'Rückgängig' }).waitFor(); const left = await rows.count();
    await page.getByRole('button', { name: 'Rückgängig' }).click(); await rows.nth(left).waitFor(); assert.equal(await page.locator('.cs-link a', { hasText: 'Kaufvertrag' }).getAttribute('href'), 'https://drive.beispiel.de/1');
    const dialog = page.locator('.cs-find-dialog'); const field = page.locator('#cs-find-q'); const pic = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}.png` }); } };
    await page.getByRole('button', { name: 'Verknüpfung hinzufügen' }).click(); await field.waitFor(); await pic('link-find-empty');
    // everything at once: other people of the address book and cases; the own case is not offered
    await field.fill('person'); await dialog.getByRole('button', { name: /Alle \d+ Kontakte zeigen/ }).waitFor(); assert.equal(await dialog.locator('.cs-hit').count(), 5); await pic('link-find-hits'); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await pic('link-find-dark'); await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await field.fill('Mit Unterlagen'); await dialog.getByText('Keine Treffer').waitFor();
    // the reason of a refusal is said in the dialog
    await page.route('**/links', (x) => (x.request().method() === 'POST' ? x.fulfill({ status: 500, json: { error: 'Gerade nicht möglich' } }) : x.continue())); await field.fill('Person 40'); await dialog.getByRole('button', { name: /Person 40/ }).click(); await dialog.getByText('Gerade nicht möglich').waitFor(); await page.unroute('**/links');
    await dialog.getByRole('button', { name: 'Kontakte', exact: true }).click(); await field.fill(`Person ${w === 390 ? 12 : 13}`); await dialog.locator('.cs-hit').first().waitFor(); await dialog.getByRole('button', { name: new RegExp(`Person ${w === 390 ? 12 : 13}`) }).click();
    await dialog.waitFor({ state: 'detached' }); await page.locator('.cs-link', { hasText: `Person ${w === 390 ? 12 : 13}` }).waitFor();
    // an address: recognised, only a name is missing; the same one twice is refused
    await page.getByRole('button', { name: 'Verknüpfung hinzufügen' }).click(); await field.fill(`https://drive.google.com/file/d/${w}/view`); await dialog.getByText('Drive-Datei erkannt').waitFor(); await pic('link-find-web');
    await page.fill('#cs-find-label', `Protokoll ${w}`); await field.fill(`drive.google.com/file/d/${w}/view`); assert.equal(await page.inputValue('#cs-find-label'), `Protokoll ${w}`, 'the name stays when the address is corrected'); await dialog.getByRole('button', { name: 'Verknüpfen' }).click(); await dialog.waitFor({ state: 'detached' }); await page.locator('.cs-link', { hasText: `Protokoll ${w}` }).getByText('Drive-Datei').waitFor();
    await page.getByRole('button', { name: 'Verknüpfung hinzufügen' }).click(); await field.fill(`https://drive.google.com/file/d/${w}/view`); await page.fill('#cs-find-label', 'x'); await dialog.getByRole('button', { name: 'Verknüpfen' }).click(); await dialog.getByText('schon verknüpft').waitFor();
    await page.context().close();
  }
});

run('Beschreibung steht oben und speichert sich; Notiz und Verlauf getrennt, Verlauf durchsuchbar', async () => {
  const about = Array.from({ length: 9 }, (_, i) => `Absatz ${i + 1} zum Stellplatz.`).join('\n');
  const c = await app.api('POST', '/api/cases', { title: 'Stellplatz klären', type: 'other', assignee_kind: 'me', description: about });
  await app.api('POST', `/api/cases/${c.number}/comments`, { text: `**Kurz:** ${'Der Verwalter meldet sich. '.repeat(20)}\nAm Ende: Skizze <b>fehlt</b>.` });
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await app.page(w, h); await page.go(`/c/${c.number}`); const top = page.locator('.cs-about'); const list = page.locator('.cs-history');
    const shot = async (name, el) => { if (process.env.SHOTS) { await el.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}.png` }); } };
    await top.getByText('Absatz 1').waitFor(); await shot('case-about', top);
    assert.ok((await top.boundingBox()).y < (await page.locator('[data-r="tasks"]').boundingBox()).y, 'before the actions');
    await top.getByRole('button', { name: 'Mehr anzeigen' }).click(); await top.getByRole('button', { name: 'Weniger anzeigen' }).waitFor();
    await top.getByRole('button', { name: 'Bearbeiten' }).click(); await page.fill('#cs-about', 'verworfen'); await top.getByRole('button', { name: 'Abbrechen' }).click(); await top.getByText('Absatz 1').waitFor(); assert.equal((await app.api('GET', `/api/cases/${c.number}`)).description.includes('verworfen'), false);
    await top.getByRole('button', { name: 'Bearbeiten' }).click(); await page.fill('#cs-about', `${about}\nNachtrag ${w}`);
    // a failed attempt keeps the text open, the next one goes through
    await page.route(`**/api/cases/${c.number}`, (x) => (x.request().method() === 'PATCH' ? x.fulfill({ status: 500, json: { error: 'Gerade nicht möglich' } }) : x.continue())); await top.getByRole('button', { name: 'Speichern' }).click(); await page.locator('.toast.error').waitFor(); assert.match(await page.inputValue('#cs-about'), new RegExp(`Nachtrag ${w}`));
    await page.unroute(`**/api/cases/${c.number}`); await top.getByRole('button', { name: 'Speichern' }).click(); await top.getByText(`Nachtrag ${w}`).waitFor();
    assert.match((await app.api('GET', `/api/cases/${c.number}`)).description, new RegExp(`Nachtrag ${w}$`));
    assert.equal(await list.locator('strong').first().innerText(), 'Kurz:'); await list.getByRole('button', { name: 'Mehr anzeigen' }).click(); await list.getByRole('button', { name: 'Weniger anzeigen' }).waitFor(); await shot('case-history', list);
    await page.fill('[data-history-q]', 'skizze <b>'); await list.locator('mark').waitFor(); assert.equal(await list.locator('.cs-event').count(), 1); assert.equal(await list.locator('mark').innerText(), 'Skizze <b>'); await shot('case-history-search', list); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await shot('case-history-dark', list); await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.fill('[data-history-q]', 'gibt es nicht'); await list.getByText('Keine Treffer').waitFor(); await page.fill('[data-history-q]', '');
    await page.getByRole('button', { name: 'Nur Notizen' }).click(); assert.equal(await list.locator('.cs-event:not(.is-comment)').count(), 0);
    await page.fill('#cs-note', `Neu ${w}`); await page.getByRole('button', { name: 'Notiz speichern' }).click(); await list.getByText(`Neu ${w}`).waitFor(); assert.equal(await page.inputValue('#cs-note'), '');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out'); await page.context().close();
  }
});

run('Aktionsknöpfe: jeder steht in seinem Bereich, Schreiben geht nach BH Versand, Folgevorgang öffnet sich', async () => {
  const c = await app.api('POST', '/api/cases', { type: 'termination', title: 'Auszug', assignee_kind: 'me', checklist: false });
  assert.ok(c.followups?.length, 'the type offers follow-up cases');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await app.page(w, h); await page.go(`/c/${c.number}`); const panel = page.locator('.bh-sd-panel');
    for (const name of ['Aktion hinzufügen', 'Zahlung vorbereiten', 'Brief oder E-Mail schreiben', 'Kosten erfassen', 'Wohnungsübergabe anlegen']) await panel.getByRole('button', { name, exact: true }).waitFor(); // strict: exactly one
    assert.equal(await panel.getByRole('button', { name: 'Schreiben', exact: true }).count(), 0);
    const write = panel.getByRole('button', { name: 'Brief oder E-Mail schreiben' }); await write.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/case-buttons-${w}.png` });
    await write.click(); await page.getByText('verschicken kannst du danach in BH Versand').waitFor(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/case-write-${w}.png` });
    if (w === 390) { await panel.getByRole('button', { name: 'Wohnungsübergabe anlegen' }).evaluate((b) => { document.querySelector('dialog').close(); b.click(); }); await page.waitForURL((u) => !u.pathname.endsWith(c.number)); await page.context().close(); continue; }
    let sent; await page.route('**/letters', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { number: 'VS-0099', url: '/dispatch/s/VS-0099' } }); }); await page.route('**/dispatch/s/VS-0099', (r) => r.fulfill({ body: 'Versand' }));
    await page.getByRole('button', { name: 'Weiter in BH Versand' }).click(); await page.getByText('Bitte einen Empfänger angeben').waitFor(); await page.fill('#cs-to', 'Person 1'); await page.locator('dialog .cs-hit').nth(5).waitFor(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/case-write-hits-${w}.png` });
    await page.locator('dialog .cs-hit').first().click(); await page.getByRole('button', { name: 'Anderen Empfänger wählen' }).click(); await page.fill('#cs-to', 'Erika Mustermann'); await page.getByRole('button', { name: '„Erika Mustermann“ als Name verwenden' }).click(); await page.getByText('Nur Name, kein Kontakt').waitFor(); await page.getByRole('button', { name: 'Weiter in BH Versand' }).click(); await page.waitForURL('**/dispatch/s/VS-0099'); assert.equal(sent.recipient.name, 'Erika Mustermann');
    // the exact name of a contact, typed only, is that contact
    await page.go(`/c/${c.number}`); await write.click(); await page.fill('#cs-to', 'Person 12'); await page.getByRole('button', { name: 'Weiter in BH Versand' }).click(); await page.waitForURL('**/dispatch/s/VS-0099'); assert.equal(sent.recipient.contact, 'C000012'); await page.context().close();
  }
});

run('„Mehr anzeigen“ nur, wenn mehr kommt: im Verlauf und in der Beschreibung, auch nach Drehen', async () => {
  const c = await app.api('POST', '/api/cases', { title: 'Texte', type: 'other', assignee_kind: 'me', description: 'Zeile\n'.repeat(5).trim() });
  const note = (text) => app.api('POST', `/api/cases/${c.number}/comments`, { text });
  for (const n of [40, 160, 330, 500, 900, 2000]) await note(`N${n} ${'Der Verwalter meldet sich. '.repeat(Math.ceil(n / 27))}`);
  await note(`Z6 ${'a\n'.repeat(6)}`); await note(`Z12 ${'a\n'.repeat(12)}`);
  const page = await app.page(1440, 900); await page.go(`/c/${c.number}`); await page.locator('.cs-event', { hasText: 'N2000' }).waitFor();
  const check = async (where) => {
    await page.waitForTimeout(150);
    const rows = await page.evaluate(() => [...document.querySelectorAll('.cs-event, .cs-about')].map((x) => {
      const t = x.querySelector('.cs-event-text, .cs-about-text'); const b = x.querySelector('[data-more]'); const before = t.offsetHeight; const cut = t.scrollHeight > t.clientHeight + 1;
      if (!b || !b.offsetHeight) return { ok: !cut, name: t.textContent.slice(0, 6) };
      b.click(); const more = t.offsetHeight - before; const label = b.textContent; b.click();
      return { ok: more > 40 && label === 'Weniger anzeigen' && t.offsetHeight === before, name: t.textContent.slice(0, 6), folds: true };
    }));
    assert.deepEqual(rows.filter((r) => !r.ok), [], where); assert.ok(rows.some((r) => r.folds)); return rows.filter((r) => r.folds).length;
  };
  const wide = await check('1440'); if (process.env.SHOTS) { await page.locator('.cs-history').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/fold-1440.png` }); }
  await page.setViewportSize({ width: 390, height: 844 }); assert.ok(await check('390') > wide, 'narrow: more texts fold');
  await page.setViewportSize({ width: 1440, height: 900 }); assert.equal(await check('back'), wide); assert.deepEqual(app.errors, []); await page.context().close();
});
