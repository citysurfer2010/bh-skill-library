'use strict';
/** Attachments without a file name (21.12.2026) were missing from every list. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { listAttachments } = require('../lib/gmail-helpers.js');
const { bodyParts, mailDocument } = require('../lib/mail-document.js');

const h = (name, value) => ({ name, value });
const part = (mimeType, id, headers = [], filename = '') => ({ mimeType, filename, headers, body: { attachmentId: id, size: 10 } });
const names = (parts) => listAttachments({ mimeType: 'multipart/mixed', parts }).map((a) => a.filename);

test('unnamed PDF, TIFF and „attachment“ parts are listed with a name; embedded pictures and large body texts are not', () => {
  assert.deepEqual(names([part('application/pdf', 'a')]), ['Anhang.pdf']);
  assert.deepEqual(names([part('image/tiff', 'a'), part('application/pdf', 'b', [], 'Rechnung.pdf'), part('application/pdf', 'c'), part('image/jpeg', 'd', [h('Content-Disposition', 'attachment')])]),
    ['Anhang 1.tif', 'Rechnung.pdf', 'Anhang 2.pdf', 'Anhang 3.jpg']);
  assert.deepEqual(names([part('image/png', 'a', [h('Content-ID', '<logo>'), h('Content-Disposition', 'inline')]), part('text/html', 'b')]), []);
});

test('an attached text without a name is listed, not shown as the message text', async () => {
  const attached = part('text/plain', 'x', [h('Content-Disposition', 'attachment')]);
  assert.deepEqual(bodyParts(attached), []);
  const { html } = await mailDocument({ payload: { mimeType: 'multipart/mixed', headers: [], parts: [attached] } }, async () => Buffer.from('geheim'));
  assert.match(html, /Anhang\.txt/); assert.doesNotMatch(html, /geheim/);
});
