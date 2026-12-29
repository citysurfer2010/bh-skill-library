'use strict';
/** The Gmail signature comes under every mail from the API, once, and replaces one the model typed (08.12.2026). */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');

const SIG = 'Anna Muster<br>Beispielweg 1<br><a href="mailto:anna@example.com">anna@example.com</a>';
let sendAs = { status: 200, data: { sendAs: [{ sendAsEmail: 'x@example.com', isPrimary: true, signature: 'alt' }, { sendAsEmail: 'anna@example.com', isDefault: true, signature: SIG }] } };
const sent = [];
gapi.gapiJSON = async (method, url, body) => {
  if (url.endsWith('/settings/sendAs')) return sendAs;
  sent.push({ method, url, body }); return { status: 200, data: { id: 'm1', threadId: 't1' } };
};
const sig = require('../lib/gmail-signature.js');
const send = require('../tools/gmail/send.js');
const draft = require('../tools/gmail/create-draft.js');
const mime = (raw) => Buffer.from(raw, 'base64url').toString('utf8');
const bodyOf = (raw) => mime(raw).split('\r\n\r\n').slice(1).join('\r\n\r\n');

test('html mail: Gmail signature of the default sender below the text, typed signature removed', async () => {
  sent.length = 0;
  await send.handler({ to: 'k@example.com', subject: 'NK', html: true, body: '<p>Hallo,</p><p>Gruß<br>Anna</p>\n<p>-- <br>\nAnna Muster<br>Tel 0170</p>' });
  const text = bodyOf(sent[0].body.raw);
  assert.match(text, /<p>Gruß<br>Anna<\/p><br><br><span class="gmail_signature_prefix">-- <\/span><br><div dir="ltr" class="gmail_signature"[^>]*>Anna Muster<br>Beispielweg 1/);
  assert.doesNotMatch(text, /Tel 0170/);
  assert.equal(text.match(/class="gmail_signature"/g).length, 1);
});

test('plain text draft gets the signature as text; signature:false and a body that has it stay as they are', async () => {
  sent.length = 0;
  await draft.handler({ to: 'k@example.com', subject: 'NK', body: 'Hallo\n\nGruß Anna\n-- \nselbst getippt' });
  assert.match(bodyOf(sent[0].body.message.raw), /Gruß Anna\n\n-- \nAnna Muster\nBeispielweg 1\nanna@example.com$/);
  assert.equal(sig.withSignature('Hallo', false, ''), 'Hallo');
  assert.equal(await sig.sign('Hallo', false, false), 'Hallo');
  const once = sig.withSignature('<p>Hi</p>', true, SIG);
  assert.equal(sig.withSignature(once, true, SIG), once, 'no second signature when a draft is updated');
});

test('no signature in Gmail or settings not readable: the mail goes out unchanged', async () => {
  sendAs = { status: 403, data: { error: { message: 'scope' } } };
  assert.equal(await sig.sign('<p>Hi</p>', true), '<p>Hi</p>');
  sendAs = { status: 200, data: { sendAs: [{ isDefault: true, signature: '' }] } };
  assert.equal(await sig.sign('Hi', false), 'Hi');
  assert.equal(sig.htmlToText('A&amp;B<br>C<div>D</div>'), 'A&B\nC\nD');
});

test('a signature that brings its own "--" line gets no second one', () => {
  const own = '<div>--</div><div><br></div><div><b>Erika Mustermann</b></div>';
  const html = sig.withSignature('<p>Hallo</p>', true, own);
  assert.doesNotMatch(html, /gmail_signature_prefix/);
  assert.equal(sig.htmlToText(html).match(/^--\s*$/gm).length, 1);
  assert.equal(sig.withSignature('Hallo', false, own), 'Hallo\n\n--\nErika Mustermann');
  assert.match(sig.withSignature('Hallo', false, 'Erika Mustermann'), /\n\n-- \nErika Mustermann$/);
});
