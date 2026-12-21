'use strict';
/** Every mail with an attachment → judged once → DMS (21.12.2026): what is kept, what is left out, pages, budget, errors. */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const f = require('./mail-fixture');
const sort = require('../lib/mail-sort');
const mailDms = require('../lib/mail-dms');

const { ME, world, mail, pdf, pass, follow, labels, row } = f;
f.setup(test);
const sent = () => world.posts.map((p) => p.body.file.name);

test('own scans are always filed: no model, no text recognition; only the address counts, not the display name', async () => {
  mail('s1', { from: 'Erika <Erika@Beispiel.de>', subject: '', attachments: [pdf('Scan21-12-2026-0900.pdf')], sent: true });
  mail('s2', { from: `"${ME}" <werbung@boese.example>` });
  world.answer = () => '{"attachments":[{"n":1,"decision":"drop","reason":"Werbung"}]}';
  await pass();
  assert.deepEqual(sent(), ['Scan21-12-2026-0900.pdf']);
  assert.equal(world.asked.length, 1, 'only the stranger is asked about'); assert.equal(world.asked[0].model, 'tier:balanced');
  assert.ok(!world.calls.some(([n, a]) => n === 'google_gmail_attachmentText' && a.messageId === 's1'));
  assert.equal(row('s2').state, 'skipped');
});

test('adverts stay out, with the reason remembered and shown; a mail is judged exactly once', async () => {
  mail('w1', { subject: 'Exposé', attachments: [pdf('expose.pdf'), pdf('agb.pdf')] });
  world.answer = () => '```json\n{"attachments":[{"n":1,"decision":"drop","reason":"Exposé"},{"n":2,"decision":"drop","reason":"AGB"}]}\n```';
  await pass(); await pass();
  assert.equal(world.posts.length, 0); assert.equal(world.asked.length, 1); assert.deepEqual(labels('w1'), []);
  const [m] = f.store.view(ME).skipped.mails;
  assert.deepEqual([m.subject, m.reason], ['Exposé', 'Nicht übernommen: expose.pdf (Exposé), agb.pdf (AGB)']);
  assert.match(m.url, /^https:\/\/mail\.google\.com\/mail\/\?authuser=erika%40beispiel\.de#all\/w1$/);
  const { user } = world.asked[0];
  assert.deepEqual([user.from, user.subject, user.attachments[0].name], ['Muster Verwaltung <post@beispiel.de>', 'Exposé', 'expose.pdf']);
  assert.match(user.mailStart, /anbei die Unterlagen/); assert.match(user.attachments[0].text, /Inhalt von expose\.pdf/);
});

test('the text of a large scan or a photo is not fetched for the question', async () => {
  mail('g1', { attachments: [{ ...pdf('grosser-scan.pdf'), size: 8_000_000 }, { name: 'foto.jpg', mime: 'image/jpeg', bytes: Buffer.from('jpg'), size: 900_000 }] });
  await pass();
  assert.ok(!world.calls.some(([n]) => n === 'google_gmail_attachmentText')); assert.equal(world.asked.length, 1);
});

test('the model talks nonsense, answers half or not at all: filed (in doubt keep)', async () => {
  for (const [i, answer] of ['Klar, das ist Werbung!', '{"attachments":"drop"}', 'Antwort: {"attachments":[{"n":1,"decision":"drop"}]}', '{"attachments":[{"n":7,"decision":"drop"},{"n":1,"decision":"vielleicht"}]}'].entries()) {
    mail(`u${i}`); world.answer = () => answer; await pass();
  }
  mail('u9'); world.answer = () => { throw new Error('LLM-Gateway antwortet 500'); }; await pass();
  assert.equal(world.posts.length, 5);
  assert.match(row('u9').parts[0].note, /judge_unavailable/);
  assert.deepEqual(sort.verdicts('{"attachments":[{"n":2,"decision":"drop","reason":"Logo"}]}', 2).map((v) => v.keep), [true, false]);
});

test('fixed rules: GIF (also declared as PNG), signature logos, calendar, contact and office files never reach model or DMS', async () => {
  const logo = await sharp({ create: { width: 200, height: 80, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const scan = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#ffffff' } }).png().toBuffer();
  mail('r1', { attachments: [{ name: 'banner.gif', mime: 'image/gif', bytes: Buffer.from('GIF89a') }, { name: 'getarnt.png', mime: 'image/png', bytes: Buffer.from('GIF89a...') }, { name: 'image001.png', mime: 'image/png', bytes: logo },
    { name: 'winzig.jpg', mime: 'image/jpeg', bytes: Buffer.from('x'), size: 900 }, { name: 'termin.ics', mime: 'text/calendar', bytes: Buffer.from('x') }, { name: 'karte.vcf', mime: 'text/vcard', bytes: Buffer.from('x') },
    { name: 'brief.docx', mime: 'application/msword', bytes: Buffer.from('x') }, { name: 'seite.png', mime: 'application/octet-stream', bytes: scan }] });
  await pass();
  assert.deepEqual(sent(), ['seite.png']);
  assert.deepEqual(world.asked[0].user.attachments.map((a) => a.name), ['getarnt.png', 'image001.png', 'seite.png'], 'what only the content can tell is still in the question');
  assert.equal(row('r1').parts.filter((p) => p.status === 'dropped').length, 7);
});

test('TIFF and WebP go along, eight attachments all of them, keys by content and finance never through the DMS', async () => {
  mail('t1', { attachments: [{ name: 'a.tif', mime: 'image/tiff', bytes: Buffer.from('II*a') }, { name: 'b.webp', mime: 'image/webp', bytes: Buffer.from('RIFFb') }, ...[1, 2, 3, 4, 5, 6].map((n) => pdf(`${n}.pdf`))] });
  await pass();
  assert.equal(world.posts.length, 8);
  const { body, headers } = world.posts[0];
  assert.equal(body.file.mime, 'image/tiff'); assert.equal(body.source_ref, mailDms.refOf('t1', Buffer.from('II*a')));
  assert.deepEqual(body.mail, { subject: 'Schreiben t1', from: 'Muster Verwaltung <post@beispiel.de>', url: mailDms.mailUrl(ME, 't1') });
  assert.deepEqual([headers['x-act-as-email'], headers['x-act-as-role'], headers['x-act-as-secret']], [ME, 'admin', 's'.repeat(40)]);
  assert.equal(world.payments.length, 0);
});

test('more than 25 mails: every page is read; what does not fit into one pass follows without searching again', async () => {
  for (let i = 0; i < 60; i++) mail(`p${i}`);
  await pass();
  assert.equal(world.posts.length, 20, 'budget of a pass');
  const searched = () => world.calls.filter(([n, a]) => n === 'google_gmail_search' && a.query !== f.documents.ORDERED).length;
  const searches = searched();
  assert.equal(f.getDb().prepare('SELECT COUNT(*) n FROM mail_docs').get().n, 60);
  await follow(3); await follow(3);
  assert.equal(world.posts.length, 60); assert.equal(searched(), searches);
});

test('15 scan mails of the own address are through in one pass', async () => {
  for (let i = 0; i < 15; i++) mail(`sc${i}`, { from: ME, sent: true, attachments: [{ ...pdf(`Scan${i}.pdf`), size: 19_000_000 }] });
  await pass();
  assert.equal(world.posts.length, 15); assert.equal(world.asked.length, 0);
});

test('over 20 MB: not handed over, "DMS/Zu prüfen" with the reason; dropped by the model it is just left out', async () => {
  mail('big', { attachments: [{ ...pdf('riesig.pdf'), size: 25_000_000 }] });
  await pass();
  assert.equal(world.posts.length, 0); assert.deepEqual(labels('big'), ['DMS/Zu prüfen']);
  assert.match(f.store.view(ME).review.mails[0].reason, /riesig\.pdf: Die Datei ist größer als 20 MB \(too_large\)/);
  mail('ad', { attachments: [{ ...pdf('katalog.pdf'), size: 25_000_000 }] });
  world.answer = () => '{"attachments":[{"n":1,"decision":"drop","reason":"Katalog"}]}';
  await pass();
  assert.deepEqual(labels('ad'), []);
});

test('DMS down: every try keeps code and text; after three "DMS/Zu prüfen", then daily for 14 days', async () => {
  mail('d1'); world.dms = 'down';
  await pass();
  assert.deepEqual([row('d1').state, row('d1').parts[0].code, labels('d1')], ['todo', 'dms_error', []]);
  assert.match(f.store.view(ME).open.mails[0].reason, /DMS kaputt \(dms_error\)/);
  await follow(2); assert.equal(world.posts.length, 1, 'half an hour between tries');
  await follow(); await follow();
  assert.equal(world.posts.length, 3); assert.deepEqual(labels('d1'), ['DMS/Zu prüfen']); assert.equal(row('d1').state, 'todo');
  await follow(); assert.equal(world.posts.length, 3, 'from now on daily');
  await follow(24 * 60); assert.equal(world.posts.length, 4);
  world.dms = 'ok'; await follow(24 * 60); assert.equal(world.posts.length, 5); assert.equal(row('d1').parts[0].tries, undefined, 'counters back to zero');
  f.settle('d1'); await follow(); assert.deepEqual(labels('d1'), ['DMS/Abgelegt']);
  mail('d2'); world.dms = 'down'; await pass(); await follow(); await follow();
  await follow(15 * 24 * 60); assert.equal(row('d2').parts[0].status, 'failed'); const n = world.posts.length;
  await follow(24 * 60); assert.equal(world.posts.length, n);
});

test('one attachment failing does not block the other', async () => {
  mail('o1', { attachments: [pdf('a.pdf'), pdf('b.pdf')] });
  mail('o2');
  world.fail.add('google_gmail_downloadAttachment'); await pass();
  assert.equal(row('o1').parts[0].code, 'gmail_download');
  world.fail.clear(); await follow();
  assert.equal(world.posts.length, 3);
});

test('409 is no failure: a run in progress is tried again soon, no inbox folder once a day, nothing is counted', async () => {
  mail('n1', { attachments: [pdf('a.pdf'), pdf('b.pdf')] }); world.dms = 'busy';
  await pass(); assert.equal(world.posts.length, 1);
  await follow(3); await follow(3); await follow(3); await follow(3);
  assert.equal(world.posts.length, 5); assert.deepEqual(labels('n1'), []);
  world.dms = 'no_inbox'; await follow(3);
  await follow(60); assert.equal(world.posts.length, 6, 'once a day');
  assert.match(f.store.view(ME).open.mails[0].reason, /Eingangsordner.*dms_no_inbox/);
  world.dms = 'ok'; await follow(24 * 60); assert.equal(world.posts.length, 8);
});

test('a mail that cannot be read: three tries, then visible and marked; a failing search is shown', async () => {
  mail('x1'); world.fail.add('google_gmail_get');
  await pass(); await follow(); await follow();
  assert.deepEqual(labels('x1'), ['DMS/Zu prüfen']); assert.match(f.store.view(ME).review.mails[0].reason, /gmail_read/);
  world.fail.add('google_gmail_search'); await pass();
  assert.match(f.store.view(ME).problem, /gmail_search/);
});

test('the timer: only 07–22 Berlin, only who switched it on, only when something is due', async () => {
  mail('z1'); world.dms = 'busy'; await pass();
  const posts = world.posts.length;
  await f.documents.tick(new Date('2027-01-10T23:30:00Z')); assert.equal(world.posts.length, posts, 'at night nothing');
  f.invoices.save(ME, { active: false }); await f.documents.tick(new Date('2027-01-11T09:00:00Z')); assert.equal(world.posts.length, posts);
  f.invoices.save(ME, { active: true }); await f.documents.tick(new Date('2027-01-11T09:00:00Z')); assert.equal(world.posts.length, posts + 1);
});
