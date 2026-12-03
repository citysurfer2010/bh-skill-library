'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { contextOf, withQuote } = require('../lib/gmail-reply.js');
const { encodeEmail, encodeHeaderValue } = require('../lib/gmail-helpers.js');
const msg = { threadId: 'T1', internalDate: String(Date.UTC(2026, 0, 2, 7, 5)), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'A <a@beispiel.de>' }, { name: 'Message-ID', value: '<neu@x>' }, { name: 'References', value: '<alt@x>' }], body: { data: Buffer.from('Zeile 1\r\nZeile <2>').toString('base64url') } } };

test('a reply stays in its conversation and quotes the mail', () => {
  const c = contextOf(msg);
  assert.equal(c.threadId, 'T1');
  assert.deepEqual(c.headers, { 'In-Reply-To': '<neu@x>', References: '<alt@x> <neu@x>' });
  assert.equal(withQuote('Danke', c, false), 'Danke\n\nAm 02.01.2026 um 08:05 schrieb A <a@beispiel.de>:\n> Zeile 1\n> Zeile <2>');
  assert.match(withQuote('<p>Danke</p>', c, true), /^<p>Danke<\/p>.*Zeile &lt;2&gt;<\/blockquote>$/s);
});
test('a mail without Message-ID still answers inside the thread', () => assert.deepEqual(contextOf({ ...msg, payload: { headers: [] } }).headers, {}));
test('line breaks cannot add headers', () => {
  assert.equal(encodeHeaderValue('To', 'a@b.de\r\nBcc: x@y.de'), 'a@b.de Bcc: x@y.de');
  assert.doesNotMatch(Buffer.from(encodeEmail({ To: 'a@b.de\nBcc: x@y.de' }, 'x'), 'base64url').toString(), /^Bcc:/m);
});
