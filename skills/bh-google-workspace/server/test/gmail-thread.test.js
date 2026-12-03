'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatThread, withoutQuotes, plainText } = require('../lib/gmail-thread.js');
const mail = (id, at, text, extra = []) => ({ id, internalDate: String(at), payload: { mimeType: 'multipart/mixed', headers: [{ name: 'Subject', value: 'Termin' }, { name: 'From', value: 'a@beispiel.de' }], parts: [{ mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } }, ...extra] } });

test('conversation is newest first, without quotes, with attachments', () => {
  const t = formatThread({ messages: [mail('alt', 1, 'Erste Mail'), mail('neu', 2, 'Antwort\n\nOn Tue, A <a@beispiel.de> wrote:\n\n> Erste Mail\n> Ende', [{ mimeType: 'application/pdf', filename: 'x.pdf', body: { attachmentId: 'A1', size: 1 } }])] });
  assert.ok(t.indexOf('ID: neu') < t.indexOf('ID: alt')); assert.equal(t.match(/Erste Mail/g).length, 1);
  assert.match(t, /x\.pdf .*A1/); assert.doesNotMatch(t, /wrote:/);
});
test('wrapped introductions go, answers below a quote stay', () => {
  assert.equal(withoutQuotes('Ja\n\nOn Fri, 2 Jan 2026 at 08:00, Muster <\ninfo@beispiel.de> wrote:\n\n> alt'), 'Ja');
  assert.equal(withoutQuotes('> Frage?\nMeine Antwort'), 'Meine Antwort');
  assert.equal(withoutQuotes('Danke\n\nAm 02.01. um 8 schrieb A <a@beispiel.de>:\n> alt'), 'Danke');
  assert.equal(withoutQuotes('> nur Zitat'), '> nur Zitat');
  assert.equal(withoutQuotes('Am Montag komme ich.\nBis dann'), 'Am Montag komme ich.\nBis dann');
});
test('HTML becomes text', () => assert.equal(plainText('<html><style>x{}</style><p>A &amp; B</p></html>').trim(), 'A & B'));
test('long conversations stay within one result and name what is missing', () => {
  const t = formatThread({ messages: Array.from({ length: 12 }, (_, i) => mail(`m${i}`, i, 'x'.repeat(5000))) });
  assert.ok(t.length < 16_000); assert.match(t, /ältere Nachricht\(en\) weggelassen: .*m0/); assert.match(t, /gekürzt/);
});
test('empty conversation does not crash', () => assert.match(formatThread({}), /^0 Nachricht/));
