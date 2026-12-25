'use strict';
/** „Adopt without moving“ (25.12.2026, lib/adopt.js): Drive is only read. Data made up. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');
const adopt = require('../lib/adopt');
const recovery = require('../lib/recovery');
const intake = require('../lib/intake');
const imports = require('../lib/imports');
const nameApply = require('../lib/name-apply');
const { getDb } = require('../lib/db');

before(fx.setup); after(fx.teardown);

const ME = 'admin@beispiel.de';
const PATH = 'Wohnungen / 01 Musterstraße 1 WE 10 / Unterlagen';
const READ_ONLY = new Set(['google_drive_get_file_metadata', 'google_drive_pdfBytes', 'google_files_text', 'google_drive_list_folder', 'google_drive_places', 'google_drive_filing_target']);
const INVOICE = { category: 'immobilien', doc_type: 'invoice', subject: 'Dachreparatur', sender: 'Dachdecker Beispiel', date: '2019-04-02', gross: '500', units: ['Musterstraße 1, Wohnung 10'], to_pay: true };
const add = (id, name, answer = INVOICE, more = {}) => { fx.drive[id] = { name, parent: 'O1', ...more }; fx.ANSWERS[id] = answer; return { id, path: PATH }; };
const post = (body, o = {}) => fx.json('/api/imports/adopt', { method: 'POST', body, ...o });
const run = async (files, unit = 'U-10') => { await post({ files, unit }); return adopt.wait(ME); };
const doc = (id) => { const d = documents.byDrive(id); return d && documents.get(d.id); };
const rows = () => getDb().prepare('SELECT count(*) AS n FROM documents').get().n;
const writes = () => fx.calls.filter(([n]) => !READ_ONLY.has(n));

test('Übernahme ohne Verschieben: Metadaten, Name und Ort bleiben, Wohnung sicher, keine Finanzen, ein Modellaufruf', async () => {
  const files = [add('a1', '190402_Dach.pdf'), add('a2', '180101_Brief.pdf', { category: 'immobilien', doc_type: 'correspondence', sender: 'Beispiel GmbH', date: '2018-01-01', units: ['Unbekannter Weg 9'] })];
  const j = await run(files);
  assert.deepEqual([j.total, j.done, j.adopted, j.failed, j.running, j.errors], [2, 2, 2, 0, false, []]);
  for (const [id, name] of [['a1', '190402_Dach.pdf'], ['a2', '180101_Brief.pdf']]) {
    const d = doc(id);
    assert.deepEqual([d.status, d.channel, d.file_name, d.file_name_manual, d.folder_id, d.folder_path, d.problem], ['filed', 'import', name, 1, 'O1', PATH, '']);
    assert.deepEqual(d.links.filter((l) => l.kind === 'unit' || l.kind === 'building').map((l) => [l.kind, l.ref]), [['unit', 'U-10']]);
    assert.ok(!d.uncertain.includes('unit'), 'the given flat is sure');
    assert.ok(d.text_excerpt && d.title);
    assert.deepEqual([fx.drive[id].name, fx.drive[id].parent], [name, 'O1']);
  }
  assert.deepEqual(writes(), [], 'Drive is only read');
  assert.equal(fx.seen.finance.length, 0);
  assert.deepEqual(fx.chatCalls, ['a1', 'a2']);
  assert.deepEqual((await fx.json('/api/imports')).items, [], 'nothing waits for approval');
  assert.deepEqual((await fx.json('/api/imports/adopt')).job.adopted, 2);
});

test('Gebäude gegeben: keine erratene Wohnung verdrängt oder ergänzt es', async () => {
  const j = await run([add('b1', 'Plan.pdf')], 'building:P2');
  assert.equal(j.adopted, 1);
  const d = doc('b1');
  assert.deepEqual(d.links.filter((l) => l.kind === 'unit' || l.kind === 'building').map((l) => [l.kind, l.ref, l.label]), [['building', 'P2', '02 Beispielweg 2']]);
  assert.ok(!d.uncertain.includes('unit'));
  assert.equal((await run([add('b2', 'Plan 2.pdf')], 'building:P2')).adopted, 1, 'a building a document already names');
});

test('Bekannt und gleicher Inhalt: übersprungen, kein neues Dokument, Datei bleibt', async () => {
  const before = rows(); const calls = fx.chatCalls.length;
  const copy = add('c1', 'Kopie.pdf', INVOICE, { pdf: Buffer.from('%PDF-1.4 a1') });
  const j = await run([{ id: 'a1', path: PATH }, copy]);
  assert.deepEqual([j.known, j.duplicates, j.adopted, j.failed], [1, 1, 0, 0]);
  assert.equal(rows(), before); assert.equal(fx.chatCalls.length, calls);
  assert.equal(fx.drive.c1.parent, 'O1');
  assert.ok(doc('a1').hints.some((h) => h.includes('Kopie.pdf')));
  assert.deepEqual(writes(), []);
});

test('Lesefehler: Fehlerliste mit Grund, kein halbes Dokument, ein zweiter Aufruf holt es nach', async () => {
  const before = rows();
  const broken = add('e1', 'Fehler.pdf'); fx.chatFail.add('e1');
  const half = add('e2', 'Halb.pdf'); fx.drive.FOLDER1 = { name: 'Unterordner', parent: 'O1', folder: true };
  fx.textOverride = (a) => (a.fileId !== 'e2' ? 'Text von e1' : JSON.stringify({ text: 'Text von e2', nextPage: null, unread: [2] }));
  const j = await run([broken, half, { id: 'weg', path: PATH }, { id: 'FOLDER1', path: PATH }]);
  assert.deepEqual([j.done, j.failed, j.adopted, j.errors.map((x) => x.id)], [4, 4, 0, ['e1', 'e2', 'weg', 'FOLDER1']]);
  assert.match(j.errors[0].reason, /Modell nicht erreichbar/); assert.match(j.errors[1].reason, /Text unvollständig/);
  assert.equal(j.errors[0].name, 'Fehler.pdf');
  assert.equal(rows(), before);
  fx.chatFail.delete('e1'); fx.textOverride = null;
  assert.equal((await run([broken])).adopted, 1);
});

test('Bezug scheitert nach dem Anlegen: die Zeile verschwindet wieder', async () => {
  const before = rows();
  getDb().exec("CREATE TRIGGER no_link BEFORE INSERT ON document_links WHEN NEW.ref = 'P2' BEGIN SELECT RAISE(ABORT, 'Bezug kaputt'); END");
  const j = await run([add('h1', 'Halbfertig.pdf')], 'building:P2');
  getDb().exec('DROP TRIGGER no_link');
  assert.deepEqual([j.failed, rows()], [1, before]);
});

test('Ohne Text: übernommen mit Hinweis, ohne Modellaufruf', async () => {
  const calls = fx.chatCalls.length;
  fx.textOverride = JSON.stringify({ text: '', nextPage: null });
  const j = await run([add('t1', 'Skizze.pdf')]);
  fx.textOverride = null;
  assert.equal(j.adopted, 1); assert.equal(fx.chatCalls.length, calls);
  assert.ok(doc('t1').hints.some((h) => h.startsWith('Kein Text')));
});

test('Eingaben und Rechte: nichts startet, die Sperre bleibt frei', async () => {
  const ok = [{ id: 'a1', path: PATH }];
  for (const body of [{ files: [], unit: 'U-10' }, { files: Array(201).fill(ok[0]), unit: 'U-10' }, { files: [{ id: 'a1' }], unit: 'U-10' }, { files: ok }, { files: ok, unit: 'U-99' }, { files: ok, unit: 'building:NOPE' }]) {
    await assert.rejects(post(body), { status: 400 });
  }
  const body = { files: ok, unit: 'unit:U-10' };
  await assert.rejects(post(body, { as: 'u@beispiel.de', role: 'user' }), { status: 403 });
  await assert.rejects(post(body, { headers: { origin: 'http://evil.example' } }), { status: 403 });
  assert.equal((await fx.t.call('/api/imports/adopt', { method: 'POST', body })).status, 401);
  assert.equal((await run(ok)).known, 1);
});

test('Nur ein Durchgang je Person', async () => {
  fx.chatDelay = 150;
  const first = await post({ files: [add('l1', 'Lang.pdf')], unit: 'U-10' });
  assert.equal(first.job.running, true);
  await assert.rejects(post({ files: [add('l2', 'Zweite.pdf')], unit: 'U-10' }), { status: 409 });
  assert.equal((await adopt.wait(ME)).adopted, 1);
  fx.chatDelay = 0;
  assert.equal(doc('l2'), null);
});

test('Danach bewegt nichts die Datei; ein abgebrochener Rest wird beim Start entfernt', async () => {
  const d = doc('a1');
  getDb().prepare('INSERT OR REPLACE INTO watch (user_email, role, inbox_id) VALUES (?, ?, ?)').run(ME, 'admin', 'INBOX00001');
  for (const id of ['f1', 'f2', 'f3']) delete fx.drive[id];
  const half = documents.create({ drive_id: 'half1', channel: 'import', source_ref: 'adopt:half1', status: 'error' }, ME);
  recovery.interrupted();
  assert.equal(documents.get(half.id), null);
  await intake.run(ME);
  await nameApply.apply('default', '');
  assert.equal(imports.skip([d.number], { email: ME, role: 'admin' }), 0);
  await assert.rejects(fx.json(`/api/documents/${d.number}/retry`, { method: 'POST' }), { status: 409 });
  assert.equal(documents.get(d.id).status, 'filed');
  assert.deepEqual(writes().filter(([n]) => /move|rename|upload|create/.test(n)), []);
  getDb().prepare('DELETE FROM watch').run();
});

test('Vorgangs-Erkennung (GET /recent) sieht den Altbestand nicht', async () => {
  const fresh = documents.create({ drive_id: 'neu1', channel: 'drive_inbox', status: 'filed' }, ME);
  const res = await fetch(`${fx.t.base}/api/external/documents/recent?days=4`, { headers: { 'x-act-as-secret': fs.readFileSync(process.env.BH_ACT_AS_FILE, 'utf8'), 'x-act-as-email': ME, 'x-act-as-role': 'admin' } });
  assert.deepEqual((await res.json()).items.map((x) => x.number), [fresh.number]);
});
