'use strict';
/** The formatted e-mail: what the preview shows is what is sent, inputs are escaped, plain shipments stay plain, old databases are upgraded. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { setup, teardown, web, app, make, ready, run, get, sent, reset } = require('./fixture');
const markup = require('../lib/mail-markup');

before(setup); after(teardown); beforeEach(reset);
const BODY = 'Guten Tag,\n\nbitte zahlen Sie **1.024,37 €** <script>alert(1)</script>.\n\n- IBAN: DE02 1203 0000 0000 2020 51\n- Zahlungsziel: **31.01.2027**\n\nViele Grüße';

test('Markup: fett und Listen, alles andere wird maskiert; Textfassung ohne Sterne', () => {
  assert.equal(markup.toHtml(BODY), '<p>Guten Tag,</p><p>bitte zahlen Sie <strong>1.024,37 €</strong> &lt;script&gt;alert(1)&lt;/script&gt;.</p><ul><li>IBAN: DE02 1203 0000 0000 2020 51</li><li>Zahlungsziel: <strong>31.01.2027</strong></li></ul><p>Viele Grüße</p>');
  assert.equal(markup.toHtml('a\nb "c" & **<i>**\n-- \nx'), '<p>a<br>b &quot;c&quot; &amp; <strong>&lt;i&gt;</strong><br>-- <br>x</p>');
  assert.doesNotMatch(markup.toText(BODY), /\*\*/);
});

test('Sendung mit body_format markup: Vorschau und Versand sind dasselbe HTML, der Betreff trägt die Vorgangsnummer einmal', async () => {
  const s = await ready({ body: BODY, body_format: 'markup', case_ref: 'V000001', subject: 'Nebenkostenabrechnung 2025, Musterstraße 3a [V000001]' });
  assert.equal(s.subject, 'Nebenkostenabrechnung 2025, Musterstraße 3a [V000001]');
  assert.equal((await get(s)).body_html, markup.toHtml(BODY));
  const quote = (await web('/api/preview', 'POST', { numbers: [s.number] })).data.items[0];
  assert.equal(quote.body_html, markup.toHtml(BODY));
  assert.equal(quote.files.length, 1);
  assert.equal((await run([s])).status, 200);
  const [[, mail]] = sent('google_gmail_send');
  assert.deepEqual([mail.body, mail.html, mail.subject], [quote.body_html, true, s.subject]);
});

test('Ohne body_format bleibt der Text reiner Text, auch mit Sternen', async () => {
  const s = await ready({ body: '**so** <b>bleibt</b> es' });
  assert.deepEqual([(await get(s)).body_format, (await get(s)).body_html], ['text', null]);
  await run([s]);
  const [[, mail]] = sent('google_gmail_send');
  assert.equal(mail.body, '**so** <b>bleibt</b> es');
  assert.equal(mail.html, undefined);
});

test('Unbekanntes Format wird abgelehnt; Werkzeuge dürfen markup setzen', async () => {
  const s = await make();
  const bad = await app(`/shipments/${s.number}`, 'PATCH', { version: s.version, body_format: 'html' });
  assert.equal(bad.status, 400);
  assert.equal((await app(`/shipments/${s.number}`, 'PATCH', { version: s.version, body_format: 'markup' })).data.body_format, 'markup');
});

test('Datenbank einer früheren Version bekommt die Spalte, alte Sendungen sind Text', () => {
  const file = path.join(process.env.DATA_DIR, 'old.db');
  const script = `
    process.env.DATA_DIR = ${JSON.stringify(process.env.DATA_DIR)};
    const config = require(${JSON.stringify(path.join(__dirname, '../lib/config'))}); config.DB_PATH = ${JSON.stringify(file)};
    const db = require(${JSON.stringify(path.join(__dirname, '../lib/db'))}).getDb();
    console.log(db.prepare('SELECT body_format AS f FROM shipments').get().f);`;
  const current = fs.readFileSync(path.join(__dirname, '../lib/db.js'), 'utf8');
  const create = /CREATE TABLE IF NOT EXISTS shipments \([\s\S]*?\n {4}\);/.exec(current)[0].replace(" body_format TEXT NOT NULL DEFAULT 'text',", '');
  const old = new DatabaseSync(file);
  old.exec(create);
  old.exec("INSERT INTO shipments (title, kind, subject, created_by, created_at, updated_at) VALUES ('alt', 'Brief', 'alt', 'a', 'a', 'a')");
  old.close();
  assert.equal(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } }).trim(), 'text');
});
