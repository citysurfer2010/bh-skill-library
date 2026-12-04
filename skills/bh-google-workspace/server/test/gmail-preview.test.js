'use strict';
/** Preview tools for apps: the quote a reply carries and a stored draft in full. */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');

const asked = [];
const answers = {};
gapi.gapiJSON = async (method, url) => { asked.push(url); return answers[url.split('?')[0].split('/').pop()] || { status: 404, data: { error: { message: 'weg' } } }; };
const quote = require('../tools/gmail/get-quote.js');
const draft = require('../tools/gmail/get-draft.js');
const text = (r) => r.content.map((c) => c.text).join('');
const b64 = (s) => Buffer.from(s).toString('base64url');

test('the quote of a reply: intro and the quoted text, as JSON', async () => {
  answers.m1 = { status: 200, data: { threadId: 'T', internalDate: String(Date.UTC(2026, 0, 2, 7, 5)), payload: { headers: [{ name: 'From', value: 'A <a@beispiel.de>' }], mimeType: 'text/plain', body: { data: b64('Wie ist der Stand?') } } } };
  assert.deepEqual(JSON.parse(text(await quote.handler({ messageId: 'm1' }))), { intro: 'Am 02.01.2026 um 08:05 schrieb A <a@beispiel.de>:', quoted: 'Wie ist der Stand?' });
});

test('a stored draft in full, with addresses, html flag and attachment names', async () => {
  answers.d1 = { status: 200, data: { message: { payload: { mimeType: 'multipart/mixed', headers: [{ name: 'To', value: 'a@b.de' }, { name: 'Bcc', value: 'c@d.de' }, { name: 'Subject', value: 'Frage' }], parts: [
    { mimeType: 'text/html', body: { data: b64('<p>Hallo</p>') } },
    { mimeType: 'application/pdf', filename: 'brief.pdf', body: { attachmentId: 'A', size: 3 } }] } } } };
  assert.deepEqual(JSON.parse(text(await draft.handler({ draftId: 'd1' }))), { to: 'a@b.de', cc: '', bcc: 'c@d.de', subject: 'Frage', body: '<p>Hallo</p>', html: true, attachments: [{ filename: 'brief.pdf' }] });
  assert.match(asked.at(-1), /drafts\/d1\?format=full$/);
});

test('a missing draft is an error, not an empty mail', async () => {
  const r = await draft.handler({ draftId: 'x/../y' });
  assert.equal(r.isError, true);
  assert.match(asked.at(-1), /drafts\/x%2F..%2Fy/);
});

const find = require('../tools/gmail/find-address.js');
test('addresses from mail headers: names with commas, plain addresses, best match first', () => {
  assert.deepEqual(find.addresses('"Lindner, Eva" <Eva@A.de>, b@c.de'), [{ name: 'Lindner, Eva', email: 'eva@a.de' }, { name: '', email: 'b@c.de' }]);
  const h = [{ value: 'Eva Lindner <eva@a.de>', date: '2026-11-01' }, { value: 'Eva Lindner <eva@a.de>, Max <max@a.de>', date: '2026-12-01' }, { value: 'Eva Meier <meier@x.de>', date: '2026-12-02' }];
  assert.deepEqual(find.rank(h, 'eva lindner'), [{ name: 'Eva Lindner', email: 'eva@a.de', count: 2, last: '2026-12-01' }]);
  assert.deepEqual(find.rank(h, 'eva').map((x) => x.email), ['eva@a.de', 'meier@x.de']);
});
