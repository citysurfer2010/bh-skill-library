'use strict';
/**
 * DMS (21.12.2026): packages, stacks, takeover, second run and schedule (fixture: test/dms-fixture.js). Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const split = require('../lib/split');
const { PDFDocument } = require('pdf-lib');

const { drive, seen, calls, json, A } = fx;
before(async () => { // the inbox of the first test file: three files read and filed
  await fx.setup();
  await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001', active: true } });
  await json('/api/watch/run', { method: 'POST' });
});
after(fx.teardown);

test('Mehrere Dokumente in einer Datei: Paket bleibt ganz mit Auszügen, Stapel wird geteilt', async () => {
  const pdf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([200, 200]); return Buffer.from(await d.save()); };
  drive.f4 = { name: 'etv.pdf', parent: 'INBOX00001', pdf: await pdf(4), text: 'Seite 1:\nText von f4 Einladung\n\nSeite 2:\nTagesordnung\n\nSeite 3:\nText von f4b Abrechnung\n\nSeite 4:\nText von f4c Plan' };
  drive.f5 = { name: 'stapel.pdf', parent: 'INBOX00001', pdf: await pdf(2), text: 'Seite 1:\nText von f5a\n\nSeite 2:\nText von f5b' };
  split.setChat(async ({ messages }) => (messages[1].content.includes('f4 Einladung')
    ? JSON.stringify({ kind: 'package', what: 'Einladung ETV', extracts: [{ pages: '4', what: 'Wirtschaftsplan' }, { pages: '3', what: 'Hausgeldabrechnung' }] })
    : JSON.stringify({ kind: 'separate', documents: [{ pages: '1', what: 'Baumarkt' }, { pages: '2', what: 'Werkstatt' }] })));
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.package, 1); assert.equal(r.split, 1); assert.equal(r.filed, 5); assert.equal(r.error, undefined);
  // the package: the whole invitation in the owners' meeting folder, both statements in the Hausgeld folder, all on WE 10
  const etv = (await json('/api/documents?q=Einladung')).items[0];
  const whole = await json(`/api/documents/${etv.number}`);
  assert.equal(drive.f4.parent, 'O2'); assert.deepEqual(whole.links, [{ kind: 'unit', ref: 'U-10', label: 'Musterstraße 1 WE 10' }]);
  assert.deepEqual(whole.children.map((c) => [c.title, c.pages, c.type_label]), [['Hausgeldabrechnung 2025 – Musterstraße 1 WE 10', '3', 'Hausgeldabrechnung'], ['Wirtschaftsplan 2027 – Musterstraße 1 WE 10', '4', 'Wirtschaftsplan']]);
  assert.equal(whole.title, 'Einladung Eigentümerversammlung 2026 – Musterstraße 1 WE 10'); // the year of the letter (26.12.12)
  const plan = await json(`/api/documents/${whole.children[1].number}`); // sorted by page
  assert.equal(plan.parent.number, whole.number); assert.deepEqual(plan.links, whole.links); // the extract is about the same flat
  assert.equal(plan.folder_id, 'O3');
  assert.match(plan.file_name, /^261120_Muster Hausverwaltung GmbH_Wirtschaftsplan_/);
  // the stack: two documents, the original kept aside
  assert.equal(drive[drive.f5.parent].name, 'Originale (aufgeteilt)');
  const shop = (await json('/api/documents?q=Baumarkt')).items[0];
  assert.equal(shop.pages, '1'); assert.equal(shop.parent_id, null); assert.equal(shop.main_cat, 'sonstiges_main');
  // per property: everything of WE 10 together
  const props = (await json('/api/properties')).items;
  assert.deepEqual(props.map((p) => [p.key, p.n]), [['unit:U-10', 4]]);
  assert.equal((await json('/api/documents?link=unit:U-10')).items.length, 4);
});

test('Aufteilung: Antworten des Modells werden streng geprüft', () => {
  assert.equal(split.ranges('{"kind":"separate","documents":[{"pages":"1"},{"pages":"3"}]}', 3), null); // gap
  assert.equal(split.ranges('{"kind":"separate","documents":[{"pages":"1-2"}]}', 2), null);
  assert.equal(split.ranges('{"kind":"package","extracts":[{"pages":"1-3"}]}', 3), null); // the whole file is no extract
  assert.equal(split.ranges('{"kind":"package","extracts":[{"pages":"2-3"},{"pages":"3"}]}', 3), null); // overlap
  assert.equal(split.ranges('{"kind":"one"}', 3), null); assert.equal(split.ranges('Unsinn', 3), null);
  assert.deepEqual(split.ranges('{"kind":"package","what":"ETV","extracts":[{"pages":"2-3","what":"WP"}]}', 4), { mode: 'package', what: 'ETV', parts: [[2, 3, 'WP']] });
  assert.deepEqual(split.pagesOf('Seite 1:\na\n\nSeite 2:\nb'), [{ page: 1, text: 'a' }, { page: 2, text: 'b' }]);
});

test('Übernahme: erst planen, nichts verschieben, nach Freigabe ablegen', async () => {
  const imports = require('../lib/imports');
  drive.DONE000001 = { name: 'Verarbeitet', folder: true };
  drive.g1 = { name: 'alt1.pdf', parent: 'DONE000001' }; drive.g2 = { name: 'alt2.pdf', parent: 'DONE000001' };
  const finance = seen.finance.length;
  const s = await json('/api/imports/scan', { method: 'POST', body: { folder: 'DONE000001' } });
  assert.equal(s.job.total, 2); assert.equal(s.folder, 'Verarbeitet');
  await imports.wait('admin@beispiel.de');
  const { items, job } = await json('/api/imports');
  assert.equal(job.done, 2); assert.equal(job.failed, 0); assert.equal(items.length, 2);
  assert.equal(drive.g1.parent, 'DONE000001'); assert.equal(drive.g1.name, 'alt1.pdf'); // nothing moved yet
  assert.equal(seen.finance.length, finance); // Zottel handed these invoices already
  const g1 = items.find((d) => d.title === 'Schornsteinfeger');
  assert.equal(g1.plan_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026'); assert.match(g1.plan_name, /^261001_Schornsteinfeger Muster_Rechnung/);
  const all = await json('/api/documents');
  assert.ok(!all.items.some((d) => d.channel === 'import')); assert.equal(all.counts.pending, 2);
  // a correction changes the plan
  const g2 = items.find((d) => d.title === 'Möbel');
  const fixed = await json(`/api/documents/${g2.number}`, { method: 'PATCH', body: { main_cat: 'fahrzeug', doc_type: 'invoice' } });
  assert.equal(fixed.plan_path, 'DMS Ablage / Fahrzeug / Rechnung / 2026');
  // approve one, skip the other
  await json('/api/imports/apply', { method: 'POST', body: { numbers: [g1.number] } });
  const done = await imports.wait('admin@beispiel.de');
  assert.equal(done.filed, 1);
  assert.notEqual(drive.g1.parent, 'DONE000001'); assert.match(drive.g1.name, /^261001_/);
  assert.equal((await json(`/api/documents/${g1.number}`)).status, 'filed');
  assert.equal((await json('/api/imports/skip', { method: 'POST', body: { numbers: [g2.number] } })).skipped, 1);
  assert.equal(drive.g2.parent, 'DONE000001'); assert.equal((await json('/api/imports')).items.length, 0);
  // a second scan leaves known files alone
  assert.equal((await json('/api/imports/scan', { method: 'POST', body: { folder: 'DONE000001' } })).job.total, 1); // g2 was skipped, so it is offered again
  await imports.wait('admin@beispiel.de');
});

test('Zweiter Lauf: nichts doppelt, Kategorien und Nachschlagen', async () => {
  const before = seen.finance.length;
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {});
  assert.equal(seen.finance.length, before);
  const meta = await json('/api/dms-meta');
  assert.ok(meta.tree.find((m) => m.code === 'immobilien').types.length >= 17); assert.ok(meta.tree.find((m) => m.code === 'immobilien').types.some((t) => t.code === 'invoice'));
  assert.equal((await json('/api/lookup/contacts')).items[0].number, 'C000007');
  assert.equal((await json('/api/lookup/contracts')).items[0].number, 'V000003');
  assert.equal((await json('/api/lookup/units')).items[0].unit_key, 'U-10');
  assert.equal((await fx.t.call('/api/documents/D999999', A)).status, 404);
  assert.equal((await fx.t.call('/api/documents', { as: 'u@beispiel.de', role: 'user' })).status, 403);
});

test('Zeitplan: nur 06 bis 23 Uhr Berlin, höchstens alle 10 Minuten', async () => {
  const intake = require('../lib/intake');
  assert.equal(intake.berlinHour(new Date('2026-12-21T05:30:00Z')), 6);
  const n = calls.length;
  await intake.tick(new Date('2026-12-21T02:00:00Z')); assert.equal(calls.length, n);
  await json('/api/watch', { method: 'PUT', body: { active: true } });
  await intake.tick(new Date('2030-01-01T10:00:00Z')); assert.ok(calls.length > n);
});

test('Aufteilen bricht ab: beim nächsten Lauf keine doppelten Teile', async () => {
  const pdf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([201, 200]); return Buffer.from(await d.save()); }; // own page size: the same file as the stack above would now be a duplicate (a split file is remembered by its content)
  drive.s1 = { name: 'stapel2.pdf', parent: 'INBOX00001', pdf: await pdf(2), text: 'Seite 1:\nText von s1a\n\nSeite 2:\nText von s1b' };
  fx.ANSWERS.s1a = { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Eins', sender: 'Absender Beispiel', date: '2026-12-08', gross: '10' };
  fx.ANSWERS.s1b = { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Zwei', sender: 'Absender Beispiel', date: '2026-12-09', gross: '20' };
  split.setChat(async () => JSON.stringify({ kind: 'separate', documents: [{ pages: '1', what: 'Eins' }, { pages: '2', what: 'Zwei' }] }));
  const uploads = () => Object.keys(drive).filter((k) => /^U\d+$/.test(k)).length; const base = uploads();
  fx.failAfter = 1; // the second part cannot be uploaded
  assert.equal((await json('/api/watch/run', { method: 'POST' })).error, 1);
  assert.equal(uploads() - base, 1); // one part is up
  await json('/api/watch/run', { method: 'POST' }); await json('/api/watch/run', { method: 'POST' });
  const refs = getRefs();
  assert.deepEqual(refs.sort(), ['split:s1:1', 'split:s1:2']); // each part once, whatever happened to its row
  assert.equal(uploads() - base, 2); // two parts, none twice
  assert.equal(drive[drive.s1.parent].name, 'Originale (aufgeteilt)');
  assert.ok(!(await json('/api/documents?status=error')).items.some((d) => d.file_name === 'stapel2.pdf')); // the marker row of the original is gone
});
const getRefs = () => require('../lib/db').getDb().prepare("SELECT source_ref FROM documents WHERE source_ref LIKE 'split:s1:%'").all().map((r) => r.source_ref);

/** A package of four pages: invitation, agenda and two statements (pages 3 and 4), model answers for all of them */
async function pack(id) {
  const d = await PDFDocument.create(); for (let i = 0; i < 4; i += 1) d.addPage([200 + id.charCodeAt(1) + i, 200]); // own page size: another file than the others
  drive[id] = { name: `${id}.pdf`, parent: 'INBOX00001', pdf: Buffer.from(await d.save()), text: `Seite 1:\nText von ${id} Einladung\n\nSeite 2:\nAgenda\n\nSeite 3:\nText von ${id}a\n\nSeite 4:\nText von ${id}b` };
  const base = { category: 'immobilien', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-21' };
  fx.ANSWERS[id] = { ...base, doc_type: 'meeting_invitation', subject: 'ETV', units: ['Musterstraße 1, Wohnung 10'] };
  fx.ANSWERS[`${id}a`] = { ...base, doc_type: 'hoa_statement', period_to: '2025-12-31' }; fx.ANSWERS[`${id}b`] = { ...base, doc_type: 'business_plan', period_to: '2027-12-31' };
  split.setChat(async () => JSON.stringify({ kind: 'package', what: 'ETV', extracts: [{ pages: '3', what: 'A' }, { pages: '4', what: 'B' }] }));
}
const rows = (id) => require('../lib/db').getDb().prepare('SELECT * FROM documents WHERE drive_id = ?').all(id);

test('Paket mit Fehlerzeile: der zweite Lauf legt das Ganze ab und macht die Auszüge', async () => {
  await pack('pk'); fx.chatFail.add('pk');
  const r0 = await json('/api/watch/run', { method: 'POST' }); assert.equal(r0.error, 1); assert.equal(rows('pk')[0].status, 'error'); // a row with this drive id exists
  fx.chatFail.delete('pk');
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.package, 1); assert.equal(r.error, undefined); assert.equal(rows('pk').length, 1); // the same row, read again
  const d = await json(`/api/documents/${rows('pk')[0].number}`);
  assert.equal(d.status, 'filed'); assert.equal(d.children.length, 2); assert.equal(d.tries, 1);
});

test('Paket: Ablegen des Ganzen bricht ab, der nächste Lauf holt Auszüge nach', async () => {
  await pack('pm'); fx.failOnce = 'google_drive_rename_file'; // the whole cannot be renamed
  assert.equal((await json('/api/watch/run', { method: 'POST' })).error, 1); assert.equal(rows('pm')[0].status, 'error');
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.package, 1); const d = await json(`/api/documents/${rows('pm')[0].number}`);
  assert.equal(d.status, 'filed'); assert.deepEqual(d.children.map((c) => c.pages), ['3', '4']);
});

test('Paket: ein Auszug, der nicht angelegt werden kann, ist ein Hinweis am Ganzen, das Ganze bleibt abgelegt', async () => {
  await pack('pq'); fx.failAfter = 0; // the first extract cannot be uploaded
  const r = await json('/api/watch/run', { method: 'POST' }); assert.equal(r.error, 1); assert.equal(r.package, 1);
  const d = await json(`/api/documents/${rows('pq')[0].number}`);
  assert.equal(d.status, 'filed'); assert.equal(d.children.length, 1); assert.match(d.hints[0], /^Auszug Seite 3 fehlt: Drive nicht erreichbar/);
});
