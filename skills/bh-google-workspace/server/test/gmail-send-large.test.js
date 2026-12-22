'use strict';
/** A large mail goes through Gmail's upload endpoint as message/rfc822 (22.12.2026): JSON `raw` is refused above a few MB. Fake API. */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');

const sent = [];
gapi.gapiJSON = async (method, url, body, headers) => {
  if (url.endsWith('/settings/sendAs')) return { status: 200, data: { sendAs: [] } };
  if (url.includes('/threads/')) return { status: 200, data: { messages: [{ payload: { headers: [{ name: 'Message-ID', value: '<a@example.com>' }] } }] } };
  sent.push({ method, url, body, headers }); return { status: 200, data: { id: 'm1', threadId: 't1' } };
};
const send = require('../tools/gmail/send.js');
const pdf = (mb) => [{ filename: 'a.pdf', mimeType: 'application/pdf', content: Buffer.alloc(mb * 1024 * 1024, 65).toString('base64') }];
const mail = { to: 'k@example.com', subject: 'Abrechnung', body: 'Hallo' };

test('small mail: unchanged, JSON with raw', async () => {
  sent.length = 0;
  const r = await send.handler({ ...mail, attachments: pdf(1) });
  assert.match(r.content[0].text, /ID: m1/);
  assert.equal(sent[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(typeof sent[0].body.raw, 'string');
});

test('large mail: upload endpoint, the MIME message itself as message/rfc822', async () => {
  sent.length = 0;
  const r = await send.handler({ ...mail, attachments: pdf(4) });
  assert.match(r.content[0].text, /ID: m1/);
  const [{ url, body, headers }] = sent;
  assert.equal(url, 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media');
  assert.ok(Buffer.isBuffer(body));
  assert.equal(headers['Content-Type'], 'message/rfc822');
  assert.match(body.subarray(0, 200).toString(), /^To: k@example\.com\r\nSubject: Abrechnung/);
  assert.ok(body.length > 5 * 1024 * 1024);
});

test('large reply: multipart with the threadId next to the message', async () => {
  sent.length = 0;
  await send.handler({ ...mail, threadId: 't77', attachments: pdf(4) });
  const [{ url, body, headers }] = sent;
  assert.equal(url, 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart');
  const boundary = /^multipart\/related; boundary="([^"]+)"$/.exec(headers['Content-Type'])[1];
  const head = body.subarray(0, 600).toString();
  assert.ok(head.startsWith(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"threadId":"t77"}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\nTo: k@example.com`), head);
  assert.match(head, /In-Reply-To: <a@example\.com>/);
  assert.ok(body.subarray(-boundary.length - 6).toString().includes(`--${boundary}--`));
});

test('gapi sends bytes as they are, not as JSON', async () => {
  assert.equal(typeof gapi.payload(Buffer.from('x')).data.length, 'number');
  assert.equal(gapi.payload(Buffer.from('x')).data.toString(), 'x');
  assert.equal(gapi.payload(Buffer.from('x')).json, false);
  assert.equal(gapi.payload({ a: 1 }).json, true);
  assert.equal(gapi.payload('raw').json, false);
});

test('above 3 MB of message (JSON with raw is no longer sure there): upload', async () => {
  sent.length = 0;
  await send.handler({ ...mail, attachments: pdf(2.5) });
  assert.match(sent[0].url, /\/upload\/.*uploadType=media$/);
});
