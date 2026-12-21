'use strict';
/** The three labels (21.12.2026): the answer "Abgelegt / Zu prüfen", the order "DMS/Ablegen", and nothing else on a mail changes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const f = require('./mail-fixture');

const { ME, world, mail, pdf, pass, follow, settle, labels, row } = f;
f.setup(test);
const setCalls = () => world.calls.filter(([n]) => n === 'google_gmail_setLabels').map(([, a]) => a);

test('the three labels are made once per person, before any mail has one', async () => {
  await pass(); await pass();
  assert.deepEqual(setCalls(), [{ messageId: '', add: ['DMS/Ablegen', 'DMS/Abgelegt', 'DMS/Zu prüfen'], remove: [] }]);
});

test('no label while the DMS is working; "Zu prüfen" turns into "Abgelegt" later; then nobody looks again', async () => {
  mail('a', { attachments: [pdf('1.pdf'), pdf('2.pdf')] });
  await pass(); assert.deepEqual(labels('a'), []);
  await follow(3); assert.equal(row('a').state, 'working'); assert.deepEqual(labels('a'), []);
  assert.equal(world.gets[0].id, 'a'); assert.equal(world.gets[0].headers['x-act-as-email'], ME);
  settle('a'); world.docs.a[1].status = 'review'; world.docs.a[1].problem = 'Datum fehlt';
  await follow(3);
  assert.deepEqual(labels('a'), ['DMS/Zu prüfen']); assert.match(f.store.view(ME).review.mails[0].reason, /2\.pdf: Datum fehlt/);
  settle('a'); await follow();
  assert.deepEqual(labels('a'), ['DMS/Abgelegt']);
  const n = world.gets.length; await follow(); await follow(24 * 60); assert.equal(world.gets.length, n);
});

test('a duplicate counts as filed; the status call failing is visible and tried again', async () => {
  mail('b'); world.dms = 'duplicate'; await pass(); await follow(3);
  assert.deepEqual(labels('b'), ['DMS/Abgelegt']);
  world.dms = 'ok'; mail('c'); await pass(); world.dms = 'down'; await follow(3);
  assert.equal(row('c').code, 'status_check');
  world.dms = 'ok'; settle('c'); await follow();
  assert.deepEqual(labels('c'), ['DMS/Abgelegt']);
});

test('a mail waiting for more than 60 days is left alone', async () => {
  mail('e'); await pass(); settle('e', 'review'); await follow(3);
  await follow(2 * 24 * 60); const n = world.gets.length; await follow(24 * 60); assert.equal(world.gets.length, n + 1, 'daily after the first day');
  await follow(61 * 24 * 60); await follow(24 * 60); assert.equal(world.gets.length, n + 2);
});

test('"DMS/Ablegen" on an old mail without attachment: the mail itself as PDF, then the order label goes', async () => {
  mail('old', { attachments: [], old: true, labels: ['DMS/Ablegen', 'Privat'] });
  await pass();
  const [{ body }] = world.posts;
  assert.equal(body.mail.whole, true); assert.equal(body.file.mime, 'application/pdf');
  assert.equal(body.source_ref, `gmail:old:${crypto.createHash('sha256').update('mail:old').digest('hex').slice(0, 16)}`);
  assert.deepEqual(labels('old'), ['Privat'], 'handed over safely: the order is done');
  settle('old'); await follow(3);
  assert.deepEqual(labels('old'), ['DMS/Abgelegt', 'Privat']); assert.equal(world.asked.length, 0);
  assert.equal(f.documents.ORDERED, 'in:anywhere label:dms-ablegen');
});

test('an order overrides "nicht ablegen": everything but logos, without a question; what was sent is not sent twice', async () => {
  mail('w', { attachments: [pdf('expose.pdf'), { name: 'logo.gif', mime: 'image/gif', bytes: Buffer.from('GIF89a') }] });
  world.answer = () => '{"attachments":[{"n":1,"decision":"drop","reason":"Werbung"}]}';
  await pass(); assert.equal(world.posts.length, 0);
  world.mails.get('w').labels.add('DMS/Ablegen'); await pass();
  assert.deepEqual(world.posts.map((p) => p.body.file.name), ['Schreiben w.pdf', 'expose.pdf']);
  assert.equal(world.asked.length, 1); assert.deepEqual(labels('w'), []);
  settle('w'); await follow(3); assert.deepEqual(labels('w'), ['DMS/Abgelegt']);
  world.mails.get('w').labels.add('DMS/Ablegen'); await pass();
  assert.equal(world.posts.length, 2); assert.deepEqual(labels('w'), ['DMS/Abgelegt']);
});

test('an order that fails for good: label off, "Zu prüfen" on; put on again it starts afresh within two minutes', async () => {
  mail('k', { attachments: [], old: true, labels: ['DMS/Ablegen'] }); world.dms = 'refuse';
  await pass();
  assert.deepEqual(labels('k'), ['DMS/Zu prüfen']); assert.match(f.store.view(ME).review.mails[0].reason, /dms_rejected/);
  await follow(); await pass(); assert.equal(world.posts.length, 1, 'no endless tries');
  world.dms = 'down'; world.mails.get('k').labels.add('DMS/Ablegen'); await follow(2);
  assert.equal(world.posts.length, 2); assert.equal(row('k').parts[0].tries, 1, 'fresh counters'); assert.deepEqual(labels('k'), ['DMS/Ablegen', 'DMS/Zu prüfen']);
  world.dms = 'ok'; await follow(); assert.deepEqual(labels('k'), ['DMS/Zu prüfen']);
  settle('k'); await follow(3); assert.deepEqual(labels('k'), ['DMS/Abgelegt']);
});

test('new orders are searched every two minutes by the timer, without the other searches', async () => {
  await pass(); world.calls.length = 0;
  mail('neu', { attachments: [], old: true, labels: ['DMS/Ablegen'] });
  await follow(2); await follow(1);
  assert.equal(world.posts.length, 1);
  assert.deepEqual(world.calls.filter(([n]) => n === 'google_gmail_search').map(([, a]) => a.query), [f.documents.ORDERED]);
});

test('an order with a file the DMS cannot take: the rest goes, "Zu prüfen" says why', async () => {
  mail('o', { labels: ['DMS/Ablegen'], attachments: [{ name: 'liste.xlsx', mime: 'application/vnd.ms-excel', bytes: Buffer.from('x') }] });
  await pass();
  assert.equal(world.posts.length, 1); assert.deepEqual(labels('o'), ['DMS/Zu prüfen']); assert.match(f.store.view(ME).review.mails[0].reason, /type_unsupported/);
});

test('labels Gmail does not take are set again later', async () => {
  mail('l', { labels: ['DMS/Ablegen'], attachments: [] }); world.fail.add('google_gmail_setLabels');
  await pass(); assert.equal(row('l').code, 'labels');
  settle('l'); await follow(3);
  world.fail.clear(); await follow();
  assert.deepEqual(labels('l'), ['DMS/Abgelegt']); assert.equal(world.posts.length, 1, 'not handed over again');
});

test('mails handed over before this run get their label, their attachments are not sent again', async () => {
  const mark = require('../lib/seen').mark;
  const ref = require('../lib/mail-dms').refOf('today', pdf('today.pdf').bytes);
  mark(ME, 'dms', 'today', 'sent'); mark(ME, 'dms', ref, 'sent');
  mail('today', { old: true });
  world.docs.today = [{ number: 'D1', status: 'filed', part: ref, payable: false }];
  await pass(); await follow(3);
  assert.deepEqual(labels('today'), ['DMS/Abgelegt']); assert.equal(world.posts.length, 0); assert.equal(row('today').subject, 'Schreiben today');
});

test('nothing on a mail changes but the three labels', async () => {
  mail('m', { labels: ['DMS/Ablegen'] }); mail('n'); await pass(); settle('m'); settle('n'); await follow(3);
  const reading = new Set(['google_gmail_search', 'google_gmail_get', 'google_gmail_attachmentText', 'google_gmail_downloadAttachment', 'google_gmail_messagePdf']);
  for (const [name, a] of world.calls) {
    if (name === 'google_gmail_setLabels') for (const l of [...a.add, ...a.remove]) assert.ok(['DMS/Ablegen', 'DMS/Abgelegt', 'DMS/Zu prüfen'].includes(l), l);
    else assert.ok(reading.has(name), name);
  }
});

test('"Mein Zottel": the section shows counts, mails with reason and link, the labels explained, everything escaped', async () => {
  mail('h', { subject: '<img src=x onerror=1>' }); await pass(); settle('h', 'review'); await follow(3);
  const window = {}; const AppShell = { esc: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/components/zottel-mail-docs.js'), 'utf8'), { window, AppShell });
  const el = {};
  window.ZottelMailDocs.draw(el, { active: true, documents: { ...f.store.view(ME), running: true } });
  assert.match(el.innerHTML, /Dokumente aus E-Mails[\s\S]*1 zu prüfen[\s\S]*Zottel ist noch dabei/);
  for (const word of ['DMS/Abgelegt', 'DMS/Zu prüfen', 'DMS/Ablegen', 'In Gmail öffnen']) assert.ok(el.innerHTML.includes(word), word);
  assert.ok(!el.innerHTML.includes('<img'), 'escaped'); assert.doesNotMatch(el.innerHTML, /style=/);
});

test('the page gets the section and a second run of the same person joins the first', async () => {
  const { startApp } = require('./helpers');
  mail('q'); const a = f.documents.run(ME); assert.equal(f.documents.run(ME), a); assert.equal(f.documents.running(ME), true); await a;
  const t = await startApp();
  try {
    const o = { as: ME, role: 'admin', headers: { origin: t.base } };
    const view = await (await t.call('/api/invoices', o)).json();
    assert.equal(view.documents.open.count, 1); assert.equal(view.documents.running, false);
    assert.equal((await t.call('/api/invoices/run', { ...o, method: 'POST' })).status, 200);
  } finally { await t.close(); }
});
