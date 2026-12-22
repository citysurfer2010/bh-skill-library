'use strict';
/** Pure rules and helpers: preselection, status, address comparison, formats, which errors mean "certainly not sent". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../lib/rules');
const { difference } = require('../lib/postage');
const { certainlyNotSent } = require('../lib/gateway');
const { euro, amountText, day } = require('../lib/format');
const files = require('../lib/files');
const { urlOf } = require('../lib/apps');

const r = { id: 1, name: 'Erika Mustermann', email: 'e@beispiel.de', street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt', country: 'Deutschland' };
const s = { email_on: 1, post_on: 1, registered: 'einwurf', body: 'Guten Tag' };
const d = (channel, state, id = 1) => ({ id, channel, state, recipient_id: channel === 'email' ? 1 : null });

test('Status wird berechnet', () => {
  const st = (list, ship = s, rec = [r], att = [{}]) => rules.status(ship, rec, att, list);
  assert.equal(st([]), 'Zu prüfen');
  assert.equal(st([], s, [], []), 'Entwurf');
  assert.equal(st([], { ...s, discarded_at: 'x' }), 'Verworfen');
  assert.equal(st([d('email', 'gesendet')]), 'Teilweise versendet');
  assert.equal(st([d('email', 'gesendet'), d('post', 'geplant', 2)]), 'Teilweise versendet');
  assert.equal(st([d('email', 'gesendet'), d('post', 'gesendet', 2)]), 'Versendet');
  assert.equal(st([d('email', 'gesendet'), d('post', 'zugestellt', 2)]), 'Zugestellt');
  assert.equal(st([d('email', 'läuft')]), 'Teilweise versendet');
  assert.equal(st([d('email', 'unklar')]), 'Fehler');
  assert.equal(st([d('email', 'fehlgeschlagen'), d('email', 'gesendet', 2), d('post', 'gesendet', 3)]), 'Versendet', 'the latest try counts');
  assert.equal(st([d('email', 'gesendet'), d('post', 'storniert', 2)]), 'Teilweise versendet');
});

test('Sperrgründe nennen, wer nichts bekommt', () => {
  assert.deepEqual(rules.blockers(s, [r], [{}]), []);
  assert.match(rules.blockers({ ...s, post_on: 0 }, [{ ...r, email: '' }], [{}]).join(), /bekommt so nichts/);
  assert.match(rules.blockers({ ...s, email_on: 0, post_on: 0 }, [r], []).join(), /Kein PDF.*Kein Versandweg/);
  assert.match(rules.blockers(s, [{ ...r, street: '' }], [{}]).join(), /fehlt die Anschrift/);
  assert.match(rules.blockers(s, [r], [{}, {}]).join(), /nur ein PDF/);
  assert.match(rules.blockers(s, [{ ...r, country: 'Österreich' }], [{}]).join(), /innerhalb Deutschlands/);
});

test('Anschrift: Schreibweisen gleich, Abweichungen nicht', () => {
  assert.equal(difference('Erika Mustermann Musterstr. 3 A 12345 Musterstadt', [r]), '');
  assert.equal(difference('Frau\nErika Mustermann\nMusterstrasse 3a\nD-12345 Musterstadt', [r]), '');
  assert.match(difference('Erika Mustermann\nMusterstraße 33a\n12345 Musterstadt', [r]), /Hausnummer/);
  assert.match(difference('Erika Mustermann\nMusterstraße 3\n12345 Musterstadt', [r]), /Hausnummer/);
  assert.match(difference('Erika Mustermann\nMusterstraße 3a\n12345 Beispielstadt', [r]), /Ort/);
  assert.match(difference(null, [r]), /keine Anschrift/);
});

test('Nur eine sichere Ablehnung gilt als nicht gesendet', () => {
  const tool = (m) => Object.assign(new Error(m), { fromTool: true });
  for (const e of [tool('LetterXpress 422: invalid'), tool('gmail.send Fehler 401: x'), tool('Die Anhänge sind zusammen größer als 24 MB'), Object.assign(new Error('x'), { notRun: true }), Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })]) assert.equal(certainlyNotSent(e), true, e.message);
  for (const e of [tool('LetterXpress 500: x'), tool('Fehler: LetterXpress antwortet nicht'), tool('gmail.send Fehler 408: x'), Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }), new Error('timeout')]) assert.equal(certainlyNotSent(e), false, e.message);
});

test('Anzeigen und Dateien', async () => {
  assert.equal(euro(123456), '1.234,56\u00a0€');
  assert.equal(amountText(-500), 'Guthaben 5,00\u00a0€');
  assert.equal(day('2026-12-31'), '31.12.2026');
  assert.equal(files.cleanName('a/b"\n.PDF'), 'a b.pdf');
  await assert.rejects(() => files.inspect('x', Buffer.from('nein')), /kein PDF/);
  await assert.rejects(() => files.inspect('x', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(files.MAX_FILE)])), /größer als 4 MB/);
  await assert.rejects(() => files.inspect('x', Buffer.from('%PDF-1.4 kaputt')), /nicht lesbar/);
  assert.equal(urlOf('dms', {}), 'http://127.0.0.1:3304');
  assert.equal(urlOf('cases', {}), null);
});
