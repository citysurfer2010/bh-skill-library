'use strict';
/**
 * DMS (21.12.2026): whole mails, own scans, TIFF/WebP, what became of a mail (GET …/mail/<id>), sender without address.
 * Data made up (Erika Mustermann, Musterstraße 1).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const { ME, HEAD, sha, mail, post, whole, attach, pdf, ofMail, doc, prompts, answers } = require('./dms-mail-helpers');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const split = require('../lib/split');
const extract = require('../lib/extract');
const documents = require('../lib/documents');
const queue = require('../lib/drop-queue');
const cleanup = require('../lib/mail-cleanup');
const { cleanSender } = require('../lib/sender-name');

const { drive, seen, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

test('sender: the name without the address, partners stay whole, the own address never', () => {
  assert.equal(cleanSender('Zahnarztpraxis Muster, Musterstraße 14, 12345 Musterstadt'), 'Zahnarztpraxis Muster');
  assert.equal(cleanSender('Müller, Meier & Partner'), 'Müller, Meier & Partner');
  assert.equal(cleanSender('Müller, Meier & Partner, Am Markt 3, 12345 Musterstadt'), 'Müller, Meier & Partner');
  assert.equal(cleanSender('Muster GmbH · Postfach 1234 · 12345 Musterstadt'), 'Muster GmbH');
  assert.equal(cleanSender('Praxis Beispiel | 12345 Musterstadt'), 'Praxis Beispiel');
  assert.equal(cleanSender('Schlossallee Hausverwaltung'), 'Schlossallee Hausverwaltung');
  assert.equal(cleanSender('Erika <erika@beispiel.de>', { addresses: ['erika@beispiel.de'] }), '');
  assert.equal(cleanSender('Scanner Büro', { names: ['scanner büro'] }), ''); assert.equal(cleanSender('Scanner Büro GmbH', { names: ['scanner büro'] }), 'Scanner Büro GmbH');
  assert.equal(extract.normalize('{"sender":"Muster GmbH, Musterweg 2"}').fields.sender_name, 'Muster GmbH');
});

test('whole mail: key of the message, correspondence with the subject as title, category from the content, never split, never to finance', async () => {
  const d = await PDFDocument.create(); d.addPage([200, 200]); d.addPage([200, 201]); const bytes = Buffer.from(await d.save());
  assert.equal((await post({ ...whole('msgw1', bytes), source_ref: `gmail:msgw1:${sha(bytes)}` })).http, 400, 'the content key is not the form of a whole mail');
  assert.equal((await post({ ...whole('msgw1', bytes), file: { name: 'a.png', mime: 'image/png', base64: Buffer.from('89504e470d0a', 'hex').toString('base64') } })).http, 415);
  answers('w1', { category: 'immobilien', doc_type: 'invoice', units: ['Musterstraße 1, Wohnung 10'], to_pay: true, gross: '10' });
  let asked = 0; split.setChat(async () => { asked += 1; return '{}'; });
  fx.textOverride = 'Seite 1:\nText von w1\n\nSeite 2:\nweiter';
  const out = await post({ ...whole('msgw1', bytes, { subject: 'WG: AW: ETV Musterstraße 1' }), payment_id: 9 });
  fx.textOverride = null; split.setChat(null);
  assert.deepEqual([out.http, out.duplicate, asked], [201, false, 0]);
  const x = await doc(out.number);
  assert.deepEqual([x.status, x.doc_type, x.main_cat, x.title, x.channel, x.finance_sent], ['filed', 'correspondence', 'immobilien', 'ETV Musterstraße 1', 'mail', 1]);
  assert.ok(x.links.some((l) => l.kind === 'payment' && l.ref === '9'));
  const again = await post(whole('msgw1', pdf('anderer-Export')));
  assert.deepEqual([again.http, again.number, again.duplicate], [200, out.number, true]);
  assert.equal(seen.finance.length, 0);
});

test('own scan: the mail address is neither told as sender nor kept; an empty subject leaves the title to the template', async () => {
  answers('w2', { sender: 'erika@beispiel.de', subject: 'Notiz' }); prompts.length = 0;
  const out = await post(whole('msgw2', pdf('w2'), { subject: '', from: 'Erika Mustermann <Erika@beispiel.de>' }));
  assert.doesNotMatch(prompts[0], /erika@|mail_sender/i); assert.match(prompts[0], /sent by the user themself or their scanner/);
  const x = await doc(out.number); assert.equal(x.sender_name, ''); assert.ok(x.uncertain.includes('sender_name'));
  assert.doesNotMatch(x.title, /erika/i); assert.match(x.title, /Notiz|Schriftverkehr/);
});

test('TIFF and WebP attachments are taken and filed as PDF', async () => {
  const picture = sharp({ create: { width: 20, height: 30, channels: 3, background: '#fff' } });
  for (const [i, [mime, bytes]] of [['image/tiff', await picture.clone().tiff().toBuffer()], ['image/webp', await picture.clone().webp().toBuffer()]].entries()) {
    answers(`img${i}`, {}); fx.textOverride = `Text von img${i}`;
    const out = await post(attach(`msgimg${i}`, bytes, {}, mime)); fx.textOverride = null;
    assert.equal(out.http, 201, out.error); const x = await doc(out.number); assert.deepEqual([x.status, x.mime], ['filed', 'application/pdf']);
  }
});

test('GET mail: own documents with part, status, payable and link; unknown mail is empty; working while processed, review when given up', async () => {
  answers('g1x', { doc_type: 'invoice' }); fx.chatFail.add('g1x');
  const bytes = pdf('g1x'); const first = await post({ ...attach('msgg1', bytes), payment_id: 31 });
  assert.equal(first.http, 201);
  const [d] = (await ofMail('msgg1')).documents;
  assert.deepEqual([d.number, d.status, d.part, d.url, d.problem], [first.number, 'working', `gmail:msgg1:${sha(bytes)}`, `/dms/d/${first.number}`, '']);
  // further hand-overs do not use up the tries of a failed file
  answers('g2x', {}); await post(attach('msgg2', pdf('g2x'))); await post(attach('msgg3', pdf('g1x'), {}));
  assert.equal((await doc(first.number)).tries, 1);
  await queue.sweepUnwatched(new Date()); assert.equal((await doc(first.number)).tries, 2, 'no watched inbox: tried again here');
  await queue.sweepUnwatched(new Date()); assert.equal((await doc(first.number)).tries, 2, 'at most every 10 minutes');
  await cleanup.run(ME);
  const [given] = (await ofMail('msgg1')).documents; assert.equal(given.status, 'review'); assert.match(given.problem, /Modell nicht erreichbar/);
  fx.chatFail.delete('g1x');
  assert.deepEqual(await ofMail('unbekannt'), { documents: [] });
  assert.deepEqual(await ofMail('msgg1', { ...HEAD, 'x-act-as-email': 'other@beispiel.de' }), { documents: [] });
  assert.equal((await fetch(`${fx.t.base}/api/external/documents/mail/msgg1`)).status, 401);
  fx.chatDelay = 0; const ok = (await ofMail('msgg2')).documents[0]; assert.deepEqual([ok.status, ok.payable, ok.doc_type], ['filed', true, 'invoice']);
});

test('the answer comes before the reading; the payment link survives a retry after a split', async () => {
  answers('p1', {}); answers('p2', {});
  const d = await PDFDocument.create(); d.addPage([201, 201]); d.addPage([202, 202]); const bytes = Buffer.from(await d.save());
  split.setChat(async () => JSON.stringify({ kind: 'separate', documents: [{ pages: '1' }, { pages: '2' }] }));
  fx.textOverride = (a) => ((a.fileId ? drive[a.fileId].pdf : Buffer.from(a.base64, 'base64')).equals(bytes) ? 'Seite 1:\nText von p1\n\nSeite 2:\nText von p2' : 'Text von p2');
  fx.chatFail.add('p2'); fx.chatDelay = 200;
  const out = await post({ ...attach('msgp', bytes), payment_id: 44 }, false);
  assert.equal(out.http, 201); assert.equal(out.status, 'working'); assert.equal(out.duplicate, false);
  assert.equal((await ofMail('msgp')).documents[0].status, 'working');
  await queue.settled(ME); fx.chatDelay = 0; fx.chatFail.delete('p2'); await cleanup.run(ME); fx.textOverride = null; split.setChat(null);
  const list = (await ofMail('msgp')).documents; assert.equal(list.length, 2); assert.ok(list.every((x) => x.part === `gmail:msgp:${sha(bytes)}` && x.status === 'filed'), JSON.stringify(list));
  for (const x of list) assert.ok((await doc(x.number)).links.some((l) => l.kind === 'payment' && l.ref === '44'), x.number);
});
