'use strict';
/** Review of 21.12.2026: no scan and no attachment may get lost silently; in doubt "DMS/Zu prüfen" with the reason. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sharp = require('sharp');
const f = require('./mail-fixture');
const senders = require('../lib/mail-senders');
const mailDms = require('../lib/mail-dms');
const labelsLib = require('../lib/mail-labels');
const { mark, unclear } = require('../lib/seen');
const { startApp } = require('./helpers');

const { ME, world, mail, pdf, pass, follow, settle, labels, row } = f;
f.setup(test);
const DAY = 24 * 60;
const sent = () => world.posts.map((p) => p.body.file.name);
const reason = (group = 'review') => f.store.view(ME)[group].mails[0].reason;
const dropSecond = () => '{"attachments":[{"n":1,"decision":"keep","reason":"x"},{"n":2,"decision":"drop","reason":"AGB"}]}';
const api = async (work) => { const t = await startApp(); try { return await work((url, method, body) => t.call(url, { as: ME, role: 'admin', method, body, headers: { origin: t.base } })); } finally { await t.close(); } };
const file = (name, mime, content, size) => ({ name, mime, bytes: Buffer.from(content, 'latin1'), ...(size ? { size } : {}) });

test('B1 own scans: a vague type is read from the content, an unknown one is "Zu prüfen", small pictures stay', async () => {
  const small = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ffffff' } }).png().toBuffer();
  mail('own', { from: ME, sent: true, attachments: [file('scan', 'application/octet-stream', '%PDF-1.4'), file('daten', 'application/octet-stream', 'PK zip'), file('liste.docx', 'application/msword', 'x'),
    { name: 'beleg.png', mime: 'image/png', bytes: small, size: 900 }, file('logo.gif', 'image/gif', 'GIF89a'), file('t.ics', 'text/calendar', 'x')] });
  await pass();
  assert.deepEqual(sent(), ['scan', 'beleg.png']); assert.equal(world.posts[0].body.file.mime, 'application/pdf');
  assert.deepEqual(labels('own'), ['DMS/Zu prüfen']); assert.match(reason(), /daten: .*type_unsupported.*liste\.docx|liste\.docx: .*type_unsupported.*daten/);
  assert.match(reason(), /Nicht übernommen: logo\.gif .*t\.ics/);
});

test('B1 every mail: what Gmail announces and what can be read must agree', async () => {
  mail('short', { announced: 3 }); mail('mine', { from: ME, sent: true, attachments: [], inline: true }); mail('device', { attachments: [], inline: true });
  await pass(); settle('short'); await follow(3);
  for (const id of ['short', 'mine']) assert.deepEqual(labels(id), ['DMS/Zu prüfen'], id);
  assert.match(f.store.view(ME).review.mails.map((m) => m.reason).join(), /attachments_unread/);
  const [left] = f.store.view(ME).skipped.mails;
  assert.deepEqual([left.id, left.reason, left.file], ['device', 'Nicht übernommen: nur eingebettete Bilder, kein Dokument', true]); assert.deepEqual(labels('device'), []);
  world.mails.get('device').labels.add('DMS/Ablegen'); await pass();
  assert.deepEqual(labels('device'), ['DMS/Zu prüfen'], 'an order for it needs a look');
});

test('B2 a mail handed over before is compared attachment by attachment; the rejected GIF logo drops out', async () => {
  const files = [1, 2, 3, 4, 5, 6].map((n) => pdf(`${n}.pdf`));
  mail('alt', { old: true, attachments: [...files, file('logo.png', 'image/png', 'GIF89a...')] });
  const ref = (a) => mailDms.refOf('alt', a.bytes);
  mark(ME, 'dms', 'alt', 'sent');
  for (const a of files.slice(0, 3)) mark(ME, 'dms', ref(a), 'sent');
  for (let i = 0; i < 3; i++) { mark(ME, 'dms', ref(files[3]), 'error'); mark(ME, 'dms', mailDms.refOf('alt', Buffer.from('GIF89a...')), 'error'); }
  world.docs.alt = files.slice(0, 3).map((a) => ({ status: 'filed', part: ref(a) }));
  await pass();
  assert.deepEqual(sent(), ['4.pdf', '5.pdf', '6.pdf'], 'what the DMS has is not sent again'); assert.equal(world.asked.length, 0);
  settle('alt'); await follow(3);
  assert.deepEqual(labels('alt'), ['DMS/Abgelegt']);
});

test('S1/S2 a duplicate keeps its real status and is asked about once a day until it is done', async () => {
  world.dms = 'duplicate'; world.dupStatus = 'review'; mail('r'); await pass(); await follow(3);
  assert.deepEqual(labels('r'), ['DMS/Zu prüfen']);
  world.dupStatus = 'working'; mail('w'); await pass(); await follow(3); await follow(); const n = world.posts.length;
  assert.equal(row('w').state, 'working'); assert.equal(n, 2, 'not again on the same day');
  world.dupStatus = 'filed'; await follow(DAY);
  assert.deepEqual([labels('r'), labels('w')], [['DMS/Abgelegt'], ['DMS/Abgelegt']]);
});

test('S3 nothing waits for ever: unknown to the DMS after a day, unfinished after 60 days', async () => {
  mail('lost'); await pass(); world.docs = {}; await follow(3);
  assert.equal(row('lost').state, 'working');
  await follow(25 * 60);
  assert.deepEqual(labels('lost'), ['DMS/Zu prüfen']); assert.match(reason(), /dms_missing/);
  mail('slow'); await pass(); await follow(3); await follow(61 * DAY);
  assert.deepEqual(labels('slow'), ['DMS/Zu prüfen']); assert.match(row('slow').parts[0].problem, /dms_timeout/); assert.equal(row('slow').nextAt, null);
});

test('S4 what was left out is shown at filed mails too, and "Doch ablegen" takes it', async () => {
  world.answer = dropSecond; mail('m', { attachments: [pdf('a.pdf'), pdf('b.pdf')] }); await pass(); settle('m'); await follow(3);
  const [m] = f.store.view(ME).filed.mails;
  assert.deepEqual([m.reason, m.file], ['Nicht übernommen: b.pdf (AGB)', true]);
  await api(async (call) => assert.equal((await call('/api/invoices/file', 'POST', { id: 'm' })).status, 200));
  assert.ok(sent().includes('b.pdf')); assert.equal(sent().filter((n) => n === 'a.pdf').length, 1);
});

test('S5 a new address brings back what was left out of its mails; the list shows more on demand', async () => {
  world.answer = () => '{"attachments":[{"n":1,"decision":"drop","reason":"Werbung"}]}';
  for (let i = 0; i < 8; i++) mail(`s${i}`, { from: 'Kopierer <scanner@beispiel.de>' });
  await pass();
  assert.equal(f.store.view(ME).skipped.mails.length, 5); assert.equal(f.store.view(ME, 25).skipped.mails.length, 8);
  await api(async (call) => {
    assert.equal((await call('/api/invoices', 'PUT', { alwaysFrom: 'scanner@beispiel.de', folder: 'kein link' })).status, 400);
    assert.deepEqual(senders.list(ME), [], 'nothing is stored when any part of the request is wrong');
    assert.equal((await call('/api/invoices', 'PUT', { alwaysFrom: 'scanner@beispiel.de' })).status, 200);
  });
  await follow(3); assert.equal(world.posts.length, 8); assert.equal(world.asked.length, 8, 'no new question');
});

test('S6 found by "from me to me": own, also from another address of the person', async () => {
  world.answer = () => '{"attachments":[{"n":1,"decision":"drop","reason":"x"}]}';
  mail('alias', { from: 'Erika <zweit@beispiel.de>', sent: true }); await pass();
  assert.equal(world.asked.length, 0); assert.equal(world.posts[0].body.mail.own_scan, true);
});

test('S7 a listed sender in spam is only shown; filing on demand sets no label there', async () => {
  senders.save(ME, ['scanner@beispiel.de']);
  mail('sp', { from: 'Kopierer <scanner@beispiel.de>', spam: true }); await pass();
  assert.equal(world.posts.length, 0); assert.match(reason(), /Spam-Ordner/); assert.equal(f.store.view(ME).review.mails[0].file, true);
  await api(async (call) => assert.equal((await call('/api/invoices/file', 'POST', { id: 'sp' })).status, 200));
  settle('sp'); await f.documents.run(ME, { search: false, at: new Date(Date.now() + 5 * 60_000) });
  assert.ok(world.posts.length >= 1); assert.deepEqual(labels('sp'), []);
  assert.ok(!world.calls.some(([n, a]) => n === 'google_gmail_setLabels' && a.messageId === 'sp'));
});

test('S8 the search window reaches back to the last successful search: 7 to 60 days; one failing search stops no other', async () => {
  const windows = () => world.calls.filter(([n, a]) => n === 'google_gmail_search' && a.query.includes('newer_than')).map(([, a]) => /newer_than:(\d+)d/.exec(a.query)[1]);
  const since = (days) => f.getDb().prepare('UPDATE invoice_watch SET docs_ok = ?').run(new Date(Date.parse('2027-03-01T09:00:00Z') - days * DAY * 60_000).toISOString());
  const at = async (days) => { since(days); world.calls.length = 0; await f.documents.run(ME, { at: new Date('2027-03-01T09:00:00Z') }); return windows()[0]; };
  assert.equal(await at(1), '7'); assert.equal(await at(30), '31'); assert.equal(await at(200), '60');
  world.failQuery = '-in:sent'; mail('o', { from: ME, sent: true }); since(30);
  const last = () => f.getDb().prepare('SELECT docs_ok FROM invoice_watch WHERE user_email = ?').get(ME).docs_ok;
  const before = last();
  await f.documents.run(ME, { at: new Date('2027-03-02T09:00:00Z') });
  assert.equal(world.posts.length, 1, 'the search for own scans still ran'); assert.equal(last(), before, 'not counted as a successful search');
  assert.match(f.store.view(ME).problem, /Suche kaputt/);
});

test('S9 a read error keeps what is known and goes on daily; success resets the counters', async () => {
  mail('g', { attachments: [pdf('a.pdf'), pdf('b.pdf')] }); world.fail.add('google_gmail_downloadAttachment'); await pass();
  const known = row('g').parts.map((p) => p.name);
  world.fail.add('google_gmail_get'); await follow(); await follow(); await follow();
  assert.deepEqual(row('g').parts.map((p) => p.name), known); assert.equal(row('g').state, 'todo'); assert.deepEqual(labels('g'), ['DMS/Zu prüfen']);
  world.fail.clear(); await follow(DAY);
  assert.equal(world.posts.length, 2); assert.equal(row('g').tries, undefined); assert.equal(row('g').parts[0].tries, undefined);
});

test('S10 no answer from finance: only the same way tries again, then "Rechnung bitte prüfen"', async () => {
  const finance = require('../lib/finance-client'); const real = finance.hand; const refs = [];
  finance.hand = async (_e, _r, body) => { refs.push(body.source_ref); throw new Error('The operation was aborted due to timeout'); };
  try {
    mail('t', { invoiceHit: true }); await f.invoices.run(ME); await pass(); settle('t', 'filed', { payable: true }); await follow(3);
    await f.invoices.run(ME); await f.invoices.run(ME); await follow();
    assert.deepEqual(refs, ['t', 't', 't']); assert.match(row('t').hint, /ist offen/); assert.deepEqual(unclear(ME), ['t']);
    mail('u', { subject: 'Muster' }); await pass(); settle('u', 'filed', { payable: true }); await follow(3);
    world.mails.get('u').invoiceHit = true; refs.length = 0; await f.invoices.run(ME);
    assert.deepEqual(refs, [], 'the invoice run does not send the text of a mail whose file may be there');
  } finally { finance.hand = real; }
});

test('S11 one broken row does not stop the others and stays visible', async () => {
  const real = labelsLib.apply; labelsLib.apply = (email, r) => { if (r.id === 'bad') throw new Error('kaputt'); return real(email, r); };
  try { mail('bad'); mail('good'); await pass(); } finally { labelsLib.apply = real; }
  assert.equal(row('bad').code, 'internal'); assert.equal(row('good').state, 'working');
  assert.match(f.store.view(ME).open.mails.map((m) => m.reason).join(), /internal/);
});

test('a search hit with only an id counts; the chat may set only the three labels', () => {
  assert.deepEqual(require('../lib/mail-search').mailsOf('ID: abc123\nID: d4 | Von: A | Betreff: B | x').map((m) => m.id), ['abc123', 'd4']);
  assert.equal(labelsLib.chatProblem('google_gmail_setLabels', { add: ['DMS/Ablegen'] }), null);
  assert.match(labelsLib.chatProblem('google_gmail_setLabels', { add: ['Privat'] }), /gmail_modify/);
  assert.equal(labelsLib.chatProblem('google_gmail_modify', { add: ['Privat'] }), null);
});

test('the section: mails before the address field, typed addresses survive, the button is free again after an error', async () => {
  mail('h'); await pass();
  const window = {}; const AppShell = { esc: (s) => String(s) }; const ZottelChat = { api: async () => { throw new Error('nein'); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/components/zottel-mail-docs.js'), 'utf8'), { window, AppShell, ZottelChat });
  const el = { querySelector: () => ({}) }; const view = { active: true, documents: { ...f.store.view(ME), running: false } };
  window.ZottelMailDocs.draw(el, view);
  assert.ok(el.innerHTML.indexOf('<ul class="zt-muted">') < el.innerHTML.indexOf('class="zt-facts"')); assert.ok(el.innerHTML.indexOf('class="zt-facts"') < el.innerHTML.indexOf('Immer ablegen von'));
  assert.match(el.innerHTML, /Konversationsansicht/);
  const button = { dataset: { file: 'h' } }; await el.onclick({ target: { closest: (q) => (q === '[data-file]' ? button : null) } });
  assert.equal(button.disabled, false);
  el.oninput({ target: { id: 'zt-senders', value: 'halb@beispiel' } }); window.ZottelMailDocs.draw(el, view);
  assert.match(el.innerHTML, /halb@beispiel<\/textarea>/);
});

test('one failed try of the invoice run and the mail never found again: after a day the file goes itself, or the hint', async () => {
  const age = () => f.getDb().prepare("UPDATE invoice_seen SET at = ? WHERE source = 'mail'").run(new Date(Date.now() - 2 * DAY * 60_000).toISOString());
  const once = async (id) => { mail(id, { invoiceHit: true }); world.finance = 'down'; await f.invoices.run(ME); world.finance = 'ok'; world.mails.get(id).invoiceHit = false; await pass(); settle(id, 'filed', { payable: true }); await follow(3); world.payments.length = 0; };
  await once('v1'); assert.equal(row('v1').payWait, true);
  age(); await follow();
  assert.equal(world.payments.length, 1); assert.ok(world.payments[0].file);
  await once('v2'); f.getDb().exec("DELETE FROM invoice_seen WHERE source = 'refused'"); age(); await follow();
  assert.equal(world.payments.length, 0, 'a marker from before says nothing about finance'); assert.match(row('v2').hint, /Rechnung bitte prüfen/);
  await once('v3'); await follow(61 * DAY);
  assert.match(row('v3').hint, /60 Tagen/); assert.equal(row('v3').payWait, undefined);
});

test('a mail that had nothing to hand over is not taken over; a later order files it', async () => {
  mark(ME, 'dms', 'leer', 'none'); mail('leer', { attachments: [], old: true }); await pass();
  assert.equal(row('leer'), undefined);
  world.mails.get('leer').labels.add('DMS/Ablegen'); await pass(); settle('leer'); await follow(3);
  assert.deepEqual(labels('leer'), ['DMS/Abgelegt']);
});

test('the content wins over the declared type', async () => {
  const jpg = await sharp({ create: { width: 600, height: 800, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
  mail('j', { attachments: [{ name: 'foto.png', mime: 'image/png', bytes: jpg }] }); await pass();
  assert.equal(world.posts[0].body.file.mime, 'image/jpeg');
});

test('labels that fail wait longer each time; a deleted mail ends with its reason and no more calls', async () => {
  mail('l', { labels: ['DMS/Ablegen'], attachments: [] }); world.fail.add('google_gmail_setLabels');
  const tries = () => world.calls.filter(([n, a]) => n === 'google_gmail_setLabels' && a.messageId === 'l').length;
  await pass(); await follow(3); assert.equal(tries(), 2);
  await follow(3); assert.equal(tries(), 2, 'half an hour now'); await follow(); assert.equal(tries(), 3);
  await follow(); assert.equal(tries(), 3, 'then daily');
  world.fail.clear(); world.gone.add('l'); await follow(DAY);
  assert.match(reason(), /Mail nicht mehr vorhanden/); assert.equal(f.store.view(ME).review.mails[0].file, false);
  mail('weg'); world.gone.add('weg'); await pass(); const n = world.calls.filter(([, a]) => a.messageId === 'weg').length;
  await follow(DAY); await pass();
  assert.equal(world.calls.filter(([, a]) => a.messageId === 'weg').length, n); assert.equal(row('weg').hint, 'Mail nicht mehr vorhanden');
});

test('a new order sends again what the DMS does not know', async () => {
  mail('mi'); await pass(); world.docs = {}; await follow(25 * 60); assert.match(reason(), /dms_missing/);
  world.mails.get('mi').labels.add('DMS/Ablegen'); await pass();
  assert.equal(sent().filter((n) => n === 'mi.pdf').length, 2);
});

test('finance is asked again after 30 minutes at the earliest, however often the status is', async () => {
  mail('p', { subject: 'Muster' }); await pass(); settle('p', 'filed', { payable: true }); world.finance = 'down';
  world.docs.p.push({ part: 'x', status: 'working' }); await follow(3);
  await follow(3); await follow(3); assert.equal(world.payments.length, 1);
  await follow(); assert.equal(world.payments.length, 2);
});
