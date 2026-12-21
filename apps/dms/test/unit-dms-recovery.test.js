'use strict';
/** Review 21.12.2026: restarts in the middle of the work, broken-off splittings, rows left behind, Google Docs, folder years. Data made up. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const split = require('../lib/split');
const extract = require('../lib/extract');
const documents = require('../lib/documents');
const recovery = require('../lib/recovery');
const cleanup = require('../lib/mail-cleanup');
const filing = require('../lib/filing');
const headlines = require('../lib/headlines');
const placeMatch = require('../lib/place-match');
const transfer = require('../lib/drive-transfer');
const { getDb } = require('../lib/db');

const { drive, seen, calls, json } = fx;
const ME = 'admin@beispiel.de';
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

extract.setChat(async ({ messages }) => JSON.stringify(fx.ANSWERS[/Text von (\w+)/.exec(messages[1].content)[1]]));
const answers = (id, a) => { fx.ANSWERS[id] = { category: 'sonstiges_main', doc_type: 'correspondence', subject: id, sender: 'Absender Beispiel', date: '2026-12-01', ...a }; };
const put = (id, over = {}) => { drive[id] = { name: `${id}.pdf`, parent: 'INBOX00001', ...over }; };
const run = () => json('/api/watch/run', { method: 'POST' });
const old = (id) => getDb().prepare("UPDATE documents SET updated_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(id);

test('after a restart a half processed document is read again without counting a try; a waiting takeover stays', async () => {
  put('r1'); answers('r1');
  const cut = documents.create({ drive_id: 'r1', file_name: 'r1.pdf', main_cat: 'sonstiges_main', text_excerpt: 'halb', channel: 'drive_inbox' }, ME);
  const waiting = documents.create({ drive_id: 'r2', file_name: 'r2.pdf', channel: 'import', status: 'new' }, ME);
  assert.equal(recovery.interrupted(), 1);
  assert.deepEqual([documents.get(cut.id).status, documents.get(cut.id).problem, documents.get(cut.id).tries], ['error', recovery.INTERRUPTED, 0]);
  assert.equal(documents.get(waiting.id).status, 'new');
  await run(); assert.equal(documents.get(cut.id).status, 'filed');
});

test('a doubt about a further statement survives a run that breaks off', async () => {
  put('d1', { text: 'Seite 1:\nEinladung\nText von d1\n\nSeite 2:\nHeizkostenabrechnung 2025' }); answers('d1');
  split.setChat(async () => '{"kind":"one"}'); fx.failOnce = 'google_drive_move_file';
  await run(); assert.equal(documents.byDrive('d1').status, 'error'); assert.match(documents.byDrive('d1').hints[0], /Heizkostenabrechnung \(Seite 2\)/);
  await run(); assert.equal(documents.byDrive('d1').status, 'review');
});

test('a Google Doc is read from its export, not by its Drive id', async () => {
  put('g1x', { native: true }); answers('g1x'); calls.length = 0;
  await run();
  const read = calls.find(([n]) => n === 'google_files_text')[1]; assert.deepEqual([read.fileId, typeof read.base64], [undefined, 'string']);
});

test('a splitting that broke off goes on with its stored plan, nested annex included; extracts exist before the whole leaves the inbox', async () => {
  const pdf = await PDFDocument.create(); for (let i = 0; i < 3; i += 1) pdf.addPage([200 + i, 200]);
  put('s1', { pdf: Buffer.from(await pdf.save()), text: 'Seite 1:\nHausgeldabrechnung 2025\nText von s1a\n\nSeite 2:\nHeizkostenabrechnung 2025\nText von s1b\n\nSeite 3:\nSchreiben\nText von s1c' });
  for (const k of ['s1a', 's1b', 's1c']) answers(k);
  let asked = 0; split.setChat(async () => { asked += 1; return JSON.stringify({ kind: 'separate', documents: [{ pages: '1-2' }, { pages: '3' }], extracts: [{ pages: '2', what: 'Heizkostenabrechnung' }] }); });
  fx.failAfter = 1; await run(); assert.equal(documents.byDrive('s1').status, 'error');
  split.setChat(async () => '{"kind":"one"}');
  await run();
  assert.equal(asked, 1); assert.deepEqual(documents.bySourcePrefix('split:s1:').map((d) => d.pages).sort(), ['1-2', '2', '3']);
  put('s2', { pdf: Buffer.from(await pdf.save()), text: 'Seite 1:\nText von s2\n\nSeite 2:\nx\nText von s2a\n\nSeite 3:\ny' }); answers('s2'); answers('s2a');
  split.setChat(async () => JSON.stringify({ kind: 'package', what: 'ETV', extracts: [{ pages: '2' }] })); calls.length = 0;
  await run(); split.setChat(null);
  const at = (test) => calls.findIndex(([n, a]) => test(n, a));
  assert.ok(at((n) => n === 'google_drive_upload_file') < at((n, a) => n === 'google_drive_move_file' && a.fileId === 's2'));
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM split_plans').get().n, 0);
});

test('an error row older than a day whose file left the inbox: finished when it is where it belongs, else for a person', async () => {
  const make = (id, parent) => { if (parent) drive[id] = { name: `${id}.pdf`, parent }; const d = documents.create({ drive_id: id, file_name: `${id}.pdf`, main_cat: 'sonstiges_main', doc_type: 'correspondence', doc_date: '2026-01-02', status: 'error' }, ME); old(d.id); return d; };
  const watch = getDb().prepare('SELECT * FROM watch WHERE user_email = ?').get(ME);
  const there = make('l1', 'root'); const target = await filing.target(ME, watch, documents.get(there.id)); drive.l1.parent = target.id;
  const gone = make('l2', 'root'); const deleted = make('l3', null); const waiting = make('l4', 'INBOX00001');
  assert.equal(await recovery.lost(ME, watch), 3);
  assert.deepEqual([there, gone, deleted, waiting].map((d) => documents.get(d.id).status), ['filed', 'review', 'review', 'error']);
  assert.match(documents.get(deleted.id).problem, /nicht gefunden/);
});

test('a yearly statement goes into the year its period ends', async () => {
  calls.length = 0;
  await filing.target(ME, {}, { main_cat: 'immobilien', doc_type: 'hoa_statement', tax_year: 2026, doc_date: '2026-05-01', period_to: '2025-12-31', links: [{ kind: 'unit', label: 'Musterstraße 1 WE 10' }] });
  assert.equal(calls.find(([n]) => n === 'google_drive_filing_target')[1].year, '2025');
});

test('headlines of metering services and administrations', () => {
  const kind = (t) => headlines.onPage(t)[0]?.kind;
  for (const t of ['Einzelabrechnung Heizung/Warmwasser', 'Heiz-, Warmwasser- und Kaltwasserabrechnung', 'Verbrauchsabrechnung Heizung', 'Heiz- und Betriebskostenabrechnung']) assert.equal(kind(t), 'heating', t);
  for (const t of ['Abrechnung Hausgeld', 'Wohngeldabrechnung 2025', 'Jahresabrechnung']) assert.equal(kind(t), 'hoa', t);
  for (const t of ['Versammlungsprotokoll', 'Niederschrift']) assert.equal(kind(t), 'minutes', t);
});

test('a street named only by its stem is unsure, no flat is linked', () => {
  assert.deepEqual(placeMatch.match([{ unit_key: 'x', label: 'Lindenweg 2, WE 1' }], 'Rechnung Linden Apotheke', { loose: true }), { unsure: true });
});

test('an old row of a file in the Mail folder never goes to finance', async () => {
  drive.MAILDIR001 = { name: 'Mail', parent: 'INBOX00001', folder: true };
  put('mm1', { parent: 'MAILDIR001' }); answers('mm1', { doc_type: 'invoice', gross: '10', to_pay: true });
  documents.create({ drive_id: 'mm0', file_name: 'mm0.pdf', mail_id: 'm0', status: 'filed' }, ME);
  const d = documents.create({ drive_id: 'mm1', file_name: 'mm1.pdf', channel: 'drive_inbox', status: 'error' }, ME); const before = seen.finance.length;
  await cleanup.run(ME);
  const after = documents.get(d.id); assert.deepEqual([after.status, after.finance_sent, !!after.mail_id, seen.finance.length], ['filed', 1, true, before]);
});

test('a file that changes while it is fetched in parts is refused', async () => {
  put('c1', { md5: 'something-else' });
  await assert.rejects(transfer.get(ME, 'c1'), /geändert/);
});
