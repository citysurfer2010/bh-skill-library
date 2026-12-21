'use strict';
/** "Immer ablegen von" and "Doch ablegen" (21.12.2026): only the real address counts, a file name is no free pass. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const f = require('./mail-fixture');
const senders = require('../lib/mail-senders');
const { startApp } = require('./helpers');

const { ME, world, mail, pdf, pass, settle, labels, row } = f;
f.setup(test);
const DROP = '{"attachments":[{"n":1,"decision":"drop","reason":"Werbung"}]}';

test('the list: exact addresses only, lower case, no doubles, at most 20', () => {
  assert.deepEqual(senders.save(ME, ' Scanner@Beispiel.de \nscanner@beispiel.de\n\nbuero@beispiel.de'), ['scanner@beispiel.de', 'buero@beispiel.de']);
  for (const bad of ['scanner', '@beispiel.de', 'a b@beispiel.de', 'Scanner <scanner@beispiel.de>', '*@beispiel.de x']) assert.throws(() => senders.save(ME, [bad]), { status: 400 }, bad);
  assert.throws(() => senders.save(ME, Array.from({ length: 21 }, (_, i) => `a${i}@beispiel.de`)), /Höchstens 20/);
  assert.deepEqual(senders.list(ME), ['scanner@beispiel.de', 'buero@beispiel.de'], 'a refused list changes nothing');
});

test('only the address in <…> counts, never the display name', () => {
  senders.save(ME, ['scanner@beispiel.de']);
  for (const own of ['scanner@beispiel.de', 'Kopierer <SCANNER@Beispiel.de>', `"x <y@boese.example>" <${ME}>`]) assert.equal(senders.isOwn(ME, own), true, own);
  for (const other of ['"scanner@beispiel.de" <x@boese.example>', '"<scanner@beispiel.de>" <x@boese.example>', 'scanner@beispiel.de <x@boese.example>', '<x@boese.example> (<scanner@beispiel.de>)', 'x@boese.example, S <scanner@beispiel.de>', 'scanner@beispiel.de.boese.example', '']) assert.equal(senders.isOwn(ME, other), false, other);
});

test('mails from a listed address are filed without the model and marked own_scan; a scan file name alone is only a hint', async () => {
  senders.save(ME, ['scanner@beispiel.de']); world.answer = () => DROP;
  mail('s', { from: 'Kopierer <scanner@beispiel.de>', subject: '', attachments: [pdf('Scan21-12-2026-0900.pdf')] });
  mail('p', { from: 'scanner@beispiel.de <x@boese.example>', attachments: [pdf('Scan21-12-2026-0901.pdf')] });
  await pass();
  assert.equal(world.asked.length, 1); assert.equal(world.asked[0].user.attachments[0].looksLikeScan, true); assert.match(world.asked[0].system, /looksLikeScan/);
  assert.equal(world.posts.length, 1); assert.equal(world.posts[0].body.mail.own_scan, true);
  assert.equal(row('p').state, 'skipped');
});

test('"Doch ablegen": the way of the label, only for an own mail that was left out', async () => {
  world.answer = () => DROP; mail('w', { attachments: [pdf('expose.pdf')] }); await pass();
  const t = await startApp();
  try {
    const o = { as: ME, role: 'admin', method: 'POST', headers: { origin: t.base } };
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'w' }, as: undefined })).status, 401);
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'w' }, as: 'max@beispiel.de' })).status, 409, 'not switched on');
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'w' }, headers: { origin: 'https://boese.beispiel.de' } })).status, 403);
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'fremd' } })).status, 404);
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'w' } })).status, 200);
    assert.equal((await t.call('/api/invoices/file', { ...o, body: { id: 'w' } })).status, 409);
    assert.deepEqual(world.posts.map((p) => p.body.file.name), ['Schreiben w.pdf', 'expose.pdf']); assert.equal(world.posts[0].body.mail.whole, true); assert.equal(world.posts[0].body.mail.own_scan, undefined);
    settle('w'); await f.documents.run(ME, { search: false, at: new Date(Date.now() + 5 * 60_000) }); assert.deepEqual(labels('w'), ['DMS/Abgelegt']);
    const put = (alwaysFrom) => t.call('/api/invoices', { ...o, method: 'PUT', body: { alwaysFrom } });
    assert.deepEqual((await (await put('scanner@beispiel.de')).json()).documents.alwaysFrom, ['scanner@beispiel.de']);
    assert.equal((await put('kein-postfach')).status, 400);
    assert.deepEqual((await (await t.call('/api/invoices', { ...o, method: 'GET' })).json()).documents.alwaysFrom, ['scanner@beispiel.de']);
  } finally { await t.close(); }
});

test('the section: the address field, "Doch ablegen" at left out mails, both send to the route', async () => {
  senders.save(ME, ['scanner@beispiel.de']); world.answer = () => DROP; mail('w', { attachments: [pdf('expose.pdf')] }); await pass();
  const window = {}; const sent = [];
  const view = () => ({ active: true, documents: { ...f.store.view(ME), running: false } });
  const AppShell = { esc: (s) => String(s) }; const ZottelChat = { api: async (...a) => { sent.push(a); return view(); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/components/zottel-mail-docs.js'), 'utf8'), { window, AppShell, ZottelChat });
  const msg = {}; const el = { querySelector: (q) => (q === '#zt-senders' ? { value: 'a@beispiel.de' } : msg) };
  window.ZottelMailDocs.draw(el, view());
  assert.match(el.innerHTML, /data-file="w"[^>]*>Doch ablegen[\s\S]*Immer ablegen von[\s\S]*scanner@beispiel\.de<\/textarea>/);
  await el.onsubmit({ preventDefault() {} });
  await el.onclick({ target: { closest: (q) => (q === '[data-file]' ? { dataset: { file: 'w' } } : null) } });
  assert.equal(JSON.stringify(sent), JSON.stringify([['PUT', '/invoices', { alwaysFrom: 'a@beispiel.de' }], ['POST', '/invoices/file', { id: 'w' }]]));
  assert.equal(el.onclick({ target: { closest: () => null } }), undefined);
});
