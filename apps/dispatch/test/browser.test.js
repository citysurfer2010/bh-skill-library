'use strict';
/** In a real browser: switches and the selection in the list, the bar at the bottom, the confirmation, one shipment, small screens. Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');
const { make, ready, run: runSend, get, sent, reset } = require('./fixture');

let app; const made = {};
before(async () => {
  app = await start();
  if (!app) return;
  reset();
  made.a = await make({ amount_cents: 40000, context: 'Wohnung 1' });
  made.b = await make({ amount_cents: -5000, context: 'Wohnung 2' });
});
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const bar = (page) => page.textContent('.vs-bar-text');
const until = async (page, check) => { for (let i = 0; i < 40; i++) { if (await check()) return; await page.waitForTimeout(100); } assert.fail('Zustand nicht erreicht'); };

run('Liste: Auswahl zählt in der Leiste, zu wenig Guthaben wird genannt, „Nur E-Mails senden“ sendet keinen Brief', async () => {
  app.fx.balance = 1;
  const page = await app.page(); await page.go('/');
  await page.locator(`[data-choose="${made.a.number}"]`).check();
  await until(page, async () => /1 E-Mail, 1 Brief, Porto 3,31\s€, Guthaben 1,00\s€: es fehlen 2,31\s€/.test(await bar(page)));
  await page.click('[data-send]');
  await page.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  assert.match(await page.textContent('dialog'), /erika@beispiel\.de[\s\S]*Musterstraße 3a[\s\S]*Guthaben reicht nicht/);
  assert.equal((await get(made.a)).reviewed, null, 'looking at the confirmation marks nothing');
  await page.getByRole('button', { name: 'Nur E-Mails senden' }).click();
  await until(page, async () => sent('google_gmail_send').length === 1);
  assert.equal(sent('letterxpress_send_letter').length, 0);
  const done = await get(made.a);
  assert.equal(done.reviewed.by, 'admin@beispiel.de', 'the confirmation marked it');
  assert.ok(done.events.some((e) => /^Geprüft: NKA\.pdf \([0-9a-f]{12}\)$/.test(e.text) && e.actor === 'admin@beispiel.de'), 'who, when, which file');
  app.fx.balance = 100;
  await page.context().close();
});

run('Brief schreiben: Empfänger wählen, Text, erstellen, Text ändern', async () => {
  const shot = (p, name, more) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, ...more });
  const page = await app.page(); await page.go('/');
  await page.getByRole('link', { name: 'Brief schreiben' }).first().click();
  await page.waitForURL('**/dispatch/new');
  await page.locator('[data-pick="to"] button').click(); await page.getByRole('option', { name: /Erika Mustermann/ }).click();
  assert.equal(await page.inputValue('[name="salutation"]'), 'Sehr geehrte Frau Mustermann,');
  assert.equal(await page.getAttribute('[data-letter-way="email"]', 'aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Brief erstellen' }).click();
  assert.match(await page.textContent('[data-problem]'), /Betreff/);
  await page.fill('[name="subject"]', 'Termin'); await page.fill('[name="text"]', 'Wir kommen am Montag.');
  await page.click('[data-letter-way="post"]');
  await shot(page, 'letter-1440');
  await page.getByRole('button', { name: 'Brief erstellen' }).click();
  await page.waitForURL(/\/s\/VS-\d+/); await page.getByRole('link', { name: 'Text ändern' }).waitFor();
  await shot(page, 'letter-record-1440');
  await page.getByRole('link', { name: 'Text ändern' }).click();
  await page.locator('[name="text"]').waitFor();
  assert.equal(await page.inputValue('[name="text"]'), 'Wir kommen am Montag.');
  await page.fill('[name="text"]', 'Wir kommen am Dienstag.');
  await page.getByRole('button', { name: 'Brief speichern' }).click();
  await page.waitForURL(/\/s\/VS-\d+$/);
  assert.equal(app.fx.docs.at(-1).values.Text, 'Wir kommen am Dienstag.');
  await page.context().close();
  const phone = await app.page(390, 844); await phone.go('/new');
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot(phone, 'letter-390', { fullPage: true });
  await phone.context().close();
});

run('Liste: Umschalter in der Zeile wird gespeichert', async () => {
  const page = await app.page(); await page.go('/');
  const row = `[data-number="${made.b.number}"][data-way="post"]`;
  await page.click(row);
  await until(page, async () => (await page.getAttribute(row, 'aria-pressed')) === 'true');
  await page.click(row);
  await page.context().close();
});

run('Datensatz: PDF links, Text ändern, Anschrift prüfen, weiter', async () => {
  const page = await app.page(); await page.go('/');
  await page.go(`/s/${made.b.number}`);
  const pdf = await page.locator('.vs-rec-pdf').boundingBox(); const side = await page.locator('.vs-rec-side').boundingBox();
  assert.ok(pdf.x + pdf.width <= side.x + 1 && pdf.height > 600, `${pdf.height}`);
  await page.locator('.vs-rec-pdf canvas').first().waitFor(); // the document viewer of the platform draws the pages
  assert.equal(await page.locator('.vs-rec-pdf iframe').count(), 0);
  await page.click('[data-fold="mail"] > summary');
  await page.fill('textarea[name="body"]', 'Neuer Text');
  await page.click('[data-save-mail]');
  await until(page, async () => (await page.textContent('.vs-history')).includes('Geändert'));
  await page.click('[data-way="post"]');
  await until(page, async () => (await page.textContent('[data-letter-check]')).includes('Anschrift im Brief stimmt'));
  assert.equal(await page.getByRole('button', { name: 'Prüfen', exact: true }).count(), 0, 'checked without a click');
  const before = await page.textContent('[data-postage]');
  await page.locator('[data-print="color"][value="true"]').check({ force: true });
  await until(page, async () => (await get(made.b)).color === true);
  assert.ok(before);
  assert.deepEqual(await page.$$eval('.vs-rec-side .vs-block h2', (list) => list.map((x) => x.textContent)), ['Empfänger', 'Versandeinstellungen', 'E-Mail', 'Zuordnung', 'Verlauf']);
  await page.locator('[data-assign="case"] button').click(); await page.getByRole('option', { name: /V000001/ }).click();
  await until(page, async () => (await get(made.b)).case_ref === 'V000001');
  await page.context().close();
});

run('Datensatz: die Nachricht ist groß zu lesen, die rechte Spalte lässt sich ziehen und merkt sich die Breite', async () => {
  reset();
  const made = await make({ amount_cents: 1500 });
  const page = await app.page(); await page.setViewportSize({ width: 1440, height: 900 }); await page.go(`/s/${made.number}`);
  const text = page.locator('[data-mail-preview]');
  assert.ok(await text.isVisible());
  assert.ok(parseFloat(await text.evaluate((el) => getComputedStyle(el).fontSize)) >= 15);
  assert.ok(!(await page.locator('textarea[name="body"]').isVisible()), 'the fields are folded until somebody changes the text');
  const width = async () => (await page.locator('.vs-rec-panel').boundingBox()).width;
  assert.ok((await width()) >= 550);
  const grip = await page.locator('.vs-rec-panel > .bh-sbr-handle').boundingBox();
  await page.mouse.move(grip.x + 3, grip.y + 200); await page.mouse.down(); await page.mouse.move(grip.x - 117, grip.y + 200, { steps: 4 }); await page.mouse.up();
  const wide = await width();
  assert.ok(wide > 660 && wide < 700, String(wide));
  await page.reload(); await page.locator('.vs-rec-panel').waitFor();
  assert.equal(await width(), wide);
  await page.dblclick('.vs-rec-panel > .bh-sbr-handle');
  assert.equal(await width(), 560);
  await page.context().close();
});

run('Datensatz: Adressbuch-Link, Kosten erklärt, gewählte Felder blau, gesperrter Brief führt zur neuen Brieffassung', async () => {
  reset(); app.fx.windowProblem = 'Der Code überdeckt Text'; app.fx.balance = 25;
  const made = await make({ amount_cents: 40000, external_key: 'properties:NK-0011' });
  const page = await app.page(); await page.setViewportSize({ width: 1440, height: 1400 }); await page.go(`/s/${made.number}`);
  await page.getByRole('link', { name: 'Im Adressbuch öffnen' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Im Adressbuch öffnen' }).getAttribute('href'), '/contacts/c/C000001');
  await until(page, async () => /25,00\s€ aufgeladen, nach diesem Brief noch 21,69\s€/.test(await page.textContent('.vs-costs')));
  assert.equal(await page.getByRole('link', { name: 'Neue Brieffassung erstellen' }).getAttribute('href'), '/properties/statements/NK-0011?letter=new');
  assert.equal(await page.locator('[data-assign="case"] .has-value').count(), 0, 'nothing chosen stays neutral');
  assert.equal(await page.locator('[data-registered] .has-value').count(), 1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vs-neu.png` });
  await page.setViewportSize({ width: 390, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vs-neu-handy.png`, fullPage: true });
  app.fx.windowProblem = ''; app.fx.balance = 100;
  await page.context().close();
});

run('Handy hoch und quer: Karten, PDF als Reiter, 44 px, nichts läuft seitlich über', async () => {
  for (const [w, h] of [[390, 844], [844, 390]]) {
    const page = await app.page(w, h, true); await page.go('/');
    await page.locator('.vs-card').first().waitFor();
    for (const b of await page.$$eval('.vs-card .vs-way, .vs-bar .bh-btn', (list) => list.map((x) => x.getBoundingClientRect().height))) assert.ok(b >= 44, `${w}: ${b}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${w}: Liste`);
    await page.go(`/s/${made.b.number}`);
    await page.locator('.vs-block').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${w}: Datensatz`);
    if (w < 700) { await page.getByRole('tab', { name: 'PDF' }).click(); assert.ok(await page.locator('.vs-pdf').isVisible()); }
    await page.context().close();
  }
});

run('Guthaben: auf jeder Seite, bei 390 px ohne Überlauf; Klick öffnet „Guthaben aufladen“; nicht abrufbar wird so genannt', async () => {
  app.fx.balance = 1;
  const page = await app.page(390, 844, true);
  for (const to of ['/', `/s/${made.b.number}`, '/settings', '/credit']) {
    await page.go(to);
    await until(page, async () => /Guthaben 1,00\s€ · Stand \d\d\.\d\d\.\d{4}, \d\d:\d\d/.test(await page.textContent('.vs-credit')));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), to);
  }
  await page.go('/'); await page.click('.vs-credit a');
  await page.getByRole('heading', { name: 'Guthaben aufladen' }).waitFor();
  assert.equal(await page.getAttribute('[data-top-up]', 'target'), '_blank');
  app.fx.fail.letterxpress_balance = new Error('weg');
  await page.click('.vs-credit [data-reload]');
  await until(page, async () => (await page.textContent('.vs-credit')).includes('Guthaben nicht abrufbar'));
  assert.doesNotMatch(await page.textContent('.vs-credit'), /1,00/);
  app.fx.fail = {}; app.fx.balance = 100;
  await page.context().close();
});

run('keine Fehler im Browser', async () => assert.deepEqual(app.errors.filter((e) => !/status of 404|409/.test(e)), []));

run('Datensatz: offene Eingaben sperren „Versenden“, nichts überschreibt sie, Speichern sichert alles', async () => {
  reset();
  const made = await make({ amount_cents: 1500 });
  const page = await app.page(); await page.go(`/s/${made.number}`);
  assert.equal(await page.locator('[data-review], .vs-approve input').count(), 0, 'no click of its own for „Geprüft“');
  await until(page, async () => page.locator('[data-send-one]').isEnabled());
  await page.click('[data-fold="mail"] > summary');
  await page.fill('textarea[name="body"]', 'Offener Text');
  await page.click('[data-fold="people"] > summary');
  await page.fill('input[name="email-0"]', 'neu@beispiel.de');
  await until(page, async () => page.locator('[data-send-one]').isDisabled());
  assert.ok(await page.getByText('Erst speichern', { exact: true }).isVisible());
  // the data comes late: no loading skeleton may wipe what is typed
  await page.route('**/api/shipments?**', async (r) => { await new Promise((done) => setTimeout(done, 400)); await r.continue(); });
  await page.click('[data-way="post"]'); // saves the way and draws again
  await until(page, async () => (await page.getAttribute('[data-way="post"]', 'aria-pressed')) === 'true');
  await page.waitForTimeout(500);
  assert.deepEqual([await page.inputValue('textarea[name="body"]'), await page.inputValue('input[name="email-0"]')], ['Offener Text', 'neu@beispiel.de']);
  await page.click('a:has-text("Versendet")'); // leaving asks first
  await page.getByRole('heading', { name: 'Änderungen verwerfen?' }).waitFor();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.click('[data-save-mail]');
  await until(page, async () => !(await page.locator('[data-unsaved]').isVisible()));
  const saved = await get(made);
  assert.deepEqual([saved.body, saved.recipients[0].email], ['Offener Text', 'neu@beispiel.de']);
  await until(page, async () => page.locator('[data-send-one]').isEnabled());
  await page.click('[data-send-one]');
  await page.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  const dialog = await page.textContent('dialog');
  for (const part of ['neu@beispiel.de', saved.subject, 'Offener Text', 'NKA.pdf']) assert.ok(dialog.includes(part), part);
  await page.context().close();
});

run('Unklar: kein technischer Text und kein aktives „Versenden“; Dialogknöpfe bei 844×390 sichtbar; Auswahlspalte bei 1280 sichtbar', async () => {
  reset();
  const s = await ready(); app.fx.fail.google_gmail_send = new Error('socket hang up'); await runSend([s]); app.fx.fail = {};
  const open = await ready({ amount_cents: 40000, body: 'Zeile\n'.repeat(30) });
  const page = await app.page(); await page.go(`/s/${s.number}`);
  assert.ok(await page.locator('[data-send-one]').isDisabled());
  assert.doesNotMatch(await page.textContent('.vs-rec-side'), /socket hang up/);
  await page.context().close();
  const low = await app.page(844, 390, true); await low.go(`/s/${open.number}`);
  await low.click('[data-send-one]'); await low.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  for (const name of ['Abbrechen', 'Verbindlich versenden']) { const b = await low.getByRole('button', { name }).boundingBox(); assert.ok(b.y + b.height <= 390 && b.height >= 44, `${name} ${b.y} ${b.height}`); }
  await low.context().close();
  const desk = await app.page(1280, 800); await desk.go('/');
  const box = await desk.locator(`[data-choose="${open.number}"]`).boundingBox();
  assert.ok(box.x + box.width <= 1280, `${box.x}`);
  await desk.context().close();
});

run('Versand: dauert die Vorprüfung, meldet die Seite das Ergebnis; „bleibt geplant“ bei „Nur E-Mails“', async () => {
  reset();
  const runs = require('../lib/runs');
  const s = await ready({ amount_cents: 40000 });
  app.fx.balance = 0.5;
  const page = await app.page(); await page.go(`/s/${s.number}`);
  await page.click('[data-send-one]'); await page.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  assert.match(await page.textContent('dialog'), /bleibt geplant/);
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  app.fx.balance = 100;
  await page.go(`/s/${s.number}`);
  await page.click('[data-send-one]'); await page.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  let go; app.fx.hold = { tool: 'letterxpress_price', promise: new Promise((r) => { go = r; }) };
  runs.limits.waitMs = 50; app.fx.balance = 0.5;
  await page.getByRole('button', { name: 'Verbindlich versenden' }).click();
  await until(page, async () => !(await page.locator('dialog').count()));
  go();
  await page.getByRole('heading', { name: 'Nicht versendet' }).waitFor();
  assert.match(await page.textContent('dialog'), /Guthaben reicht nicht/);
  runs.limits.waitMs = 5000; app.fx.balance = 100;
  await page.context().close();
});

run('Speichern schlägt fehl (409): Eingabe, Hinweis und Sperre bleiben, für Text und für Empfänger', async () => {
  reset();
  for (const [field, typed, button] of [['textarea[name="body"]', 'Nicht verlieren', '[data-save-mail]'], ['input[name="email-0"]', 'anders@beispiel.de', '[data-save-people]']]) {
    const s = await ready({ amount_cents: 1500 });
    const page = await app.page(); await page.go(`/s/${s.number}`);
    await page.route('**/api/shipments/VS-*', (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Inzwischen geändert, bitte neu laden' }) }) : r.continue()));
    await page.click(`[data-fold="${field.startsWith('input') ? 'people' : 'mail'}"] > summary`);
    await page.fill(field, typed);
    const answered = page.waitForResponse((r) => r.url().includes('/api/preview'));
    await page.click(button); await answered; await page.waitForTimeout(300);
    assert.equal(await page.inputValue(field), typed);
    assert.ok(await page.locator('[data-send-one]').isDisabled(), 'still locked');
    assert.match(await page.textContent('[data-unsaved]'), /Nicht gespeichert: Inzwischen geändert/);
    assert.ok(await page.locator('[data-unsaved]').isVisible());
    await page.context().close();
  }
});

run('Ähnliche E-Mail: als gesendet nur nach ausdrücklicher Wahl; Neustart in der Vorprüfung wird gemeldet', async () => {
  reset();
  const s = await ready(); app.fx.fail.google_gmail_send = new Error('socket hang up'); await runSend([s]); app.fx.fail = {};
  app.fx.gmailFound = true; app.fx.hitToken = '';
  const page = await app.page(); await page.go(`/s/${s.number}`);
  await page.getByRole('button', { name: 'Beim Anbieter nachsehen' }).click();
  await page.getByRole('button', { name: 'Ähnliche als gesendet werten' }).click();
  await page.getByRole('heading', { name: 'Als gesendet werten?' }).waitFor();
  await page.getByRole('button', { name: 'Ja, das war diese E-Mail' }).click();
  await until(page, async () => (await get(s)).deliveries[0].state === 'gesendet');
  const other = await ready({ amount_cents: 40000 });
  await page.go(`/s/${other.number}`);
  await page.route('**/api/send', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ started: true, checking: true, run: 'vor-dem-neustart' }) }));
  await page.click('[data-send-one]'); await page.getByRole('button', { name: 'Verbindlich versenden' }).click();
  await page.getByRole('heading', { name: 'Unterbrochen' }).waitFor();
  assert.match(await page.textContent('dialog'), /neu gestartet/);
  await page.context().close();
});

run('Ein Umbruchwert: bei 900 px Karten, darüber Tabelle', async () => {
  reset(); await ready();
  for (const [w, cards] of [[800, true], [901, false]]) {
    const page = await app.page(w, 800, false); await page.go('/');
    await page.locator(cards ? '.vs-card' : '.bhdt').first().waitFor();
    assert.equal(await page.locator('.vs-card').count() > 0, cards, `${w}`);
    await page.context().close();
  }
});

run('Sammelversand: alle Gewählten stehen vor dem Bestätigen da, Abbrechen ändert nichts, Bestätigen sendet jede einmal', async () => {
  reset();
  const two = [await make({ amount_cents: 1100 }), await make({ amount_cents: 1200 })];
  const page = await app.page(); await page.go('/');
  for (const s of two) await page.locator(`[data-choose="${s.number}"]`).check();
  await page.click('[data-send]');
  await page.getByRole('heading', { name: 'Jetzt versenden?' }).waitFor();
  assert.equal(await page.locator('.vs-confirm > li').count(), 2);
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  assert.deepEqual([(await get(two[0])).reviewed, sent('google_gmail_send').length], [null, 0]);
  await page.click('[data-send]');
  await page.getByRole('button', { name: 'Verbindlich versenden' }).dblclick();
  await until(page, async () => sent('google_gmail_send').length === 2);
  await require('../lib/send').settled();
  assert.equal(sent('google_gmail_send').length, 2, 'a double click sends nothing twice');
  await page.context().close();
});

run('Sendungsnummer: Link in Sendung und Liste, vorher der Hinweis, dass sie noch kommt', async () => {
  const s = await ready({ amount_cents: 40000, recipients: [{ ...(made.a.recipients[0]), email: '' }] }); await runSend([s]);
  const { getDb } = require('../lib/db');
  const page = await app.page(); await page.go(`/s/${s.number}`);
  await page.locator('.vs-delivery', { hasText: 'Noch nicht vom Anbieter gemeldet' }).waitFor();
  getDb().prepare("UPDATE deliveries SET tracking = 'RR123456785DE' WHERE channel = 'post' AND to_name = ? AND shipment_id = (SELECT id FROM shipments WHERE number = ?)").run(s.recipients[0].name, s.number);
  await page.go(`/s/${s.number}`);
  const link = page.locator('.vs-delivery a', { hasText: 'RR123456785DE' }); await link.waitFor();
  assert.match(await link.getAttribute('href'), /piececode=RR123456785DE$/);
  assert.equal(await link.getAttribute('target'), '_blank');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/track-record.png` });
  await page.go('/sent');
  await page.locator('a[href*="piececode=RR123456785DE"]').first().waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/track-list.png` });
  await page.context().close();
});
