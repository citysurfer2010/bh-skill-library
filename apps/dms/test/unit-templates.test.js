'use strict';
/**
 * Name templates (docs/METADATA.md, „Bezeichnung und Dateiname“): engine, placeholders, Drive-safe names, levels, start values = the former
 * fixed rules, applying to existing documents (title_manual, file_name_manual, 50 per call), API. Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const templates = require('../lib/templates');
const nameTemplates = require('../lib/name-templates');
const nameApply = require('../lib/name-apply');
const documents = require('../lib/documents');
const docTypes = require('../lib/doc-types');
const filing = require('../lib/filing');
const { title } = require('../lib/title');
const { getDb } = require('../lib/db');

const { drive, json, calls } = fx;
before(fx.setup); after(fx.teardown);

const UNIT = { kind: 'unit', label: 'Musterstraße 3a WE 27' };
const base = { main_cat: 'immobilien', doc_type: 'invoice', number: 'D000012', sender_name: 'Muster Heizung GmbH', subject: 'Heizungswartung', invoice_no: 'R-77', doc_date: '2026-11-03', gross_cents: 123456, tax_year: 2026, links: [UNIT, { kind: 'contact', label: 'Erika Mustermann' }] };
const r = (tpl, doc = base, o) => templates.render(tpl, doc, o);

test('Platzhalter und Formate', () => {
  assert.equal(r('{Dokumentart}|{Kategorie}|{Absender}|{Betreff}|{Rechnungsnummer}'), 'Rechnung|Immobilien|Muster Heizung GmbH|Heizungswartung|R-77');
  assert.equal(r('{Datum}'), '03.11.2026'); assert.equal(r('{Datum:JJJJ-MM-TT}'), '2026-11-03'); assert.equal(r('{Datum:JJMMTT}'), '261103'); assert.equal(r('{Datum:MM/JJJJ}'), '11/2026'); assert.equal(r('{Datum:JJJJ}'), '2026');
  assert.equal(r('{Datum}', { ...base, doc_date: null, received_at: '2026-12-01T10:00:00Z' }), '01.12.2026'); // no document date: the day it came in
  assert.equal(r('{Bezug}', { ...base, links: [{ kind: 'unit', label: 'Musterstraße 3a, WE 27, WE 27' }] }), 'Musterstraße 3a, WE 27');
  assert.equal(r('{Bezug}'), 'Musterstraße 3a WE 27'); assert.equal(r('{Person}'), 'Erika Mustermann'); assert.equal(r('{Bezug}', { ...base, links: [{ kind: 'building', label: 'Haus A' }, UNIT] }), 'Musterstraße 3a WE 27');
  assert.equal(r('{Betrag}'), '1.234,56'); assert.equal(r('{Nummer}'), 'D000012'); assert.equal(r('{Steuerjahr}'), '2026'); assert.equal(r('{Vertrag}', { ...base, links: [{ kind: 'contract', label: 'Krankenversicherung' }] }), 'Krankenversicherung');
  assert.equal(r('{Zeitraum}', { ...base, period_from: '2025-01-01', period_to: '2025-12-31' }), '2025');
  assert.equal(r('{Zeitraum}', { ...base, period_from: '2025-01-01', period_to: '2025-06-30' }), '01.2025–06.2025');
  assert.equal(r('{Zeitraum:JJJJ}', { ...base, period_from: '2025-01-01', period_to: '2025-06-30' }), '2025'); assert.equal(r('{Zeitraum}', { ...base, tax_year: 2024 }), '2024');
  assert.equal(r('{Absender:6}'), 'Muster'); assert.equal(r('{Betreff|Absender}', { ...base, subject: '' }), 'Muster Heizung GmbH'); assert.equal(r('{Vertrag|"ohne Vertrag"}'), 'ohne Vertrag');
  assert.equal(r('{Betreff} || {Dokumentart} {Rechnungsnummer}'), 'Heizungswartung'); assert.equal(r('{Betreff} || {Dokumentart} {Rechnungsnummer}', { ...base, subject: '' }), 'Rechnung R-77');
});

test('Leere Werte entfallen samt Trennern', () => {
  const none = { ...base, invoice_no: '', contract_no: '', subject: '', links: [] };
  assert.equal(r('{Dokumentart} {Rechnungsnummer} – {Bezug}', none), 'Rechnung'); assert.equal(r('{Dokumentart} {Rechnungsnummer} – {Bezug}', { ...none, links: [UNIT] }), 'Rechnung – Musterstraße 3a WE 27');
  assert.equal(r('{Bezug} – {Dokumentart}', none), 'Rechnung'); assert.equal(r('{Absender} – {Bezug} – {Dokumentart}', none), 'Muster Heizung GmbH – Rechnung');
  assert.equal(r('{Dokumentart} ({Rechnungsnummer})', none), 'Rechnung'); assert.equal(r('{Dokumentart} ({Rechnungsnummer})'), 'Rechnung (R-77)'); assert.equal(r('{Dokumentart} [{Bezug}]', none), 'Rechnung');
  assert.equal(r('{Dokumentart}  -  {Betreff}   {Bezug}', none), 'Rechnung'); assert.equal(r('Rechnung vom {Datum:MM/JJJJ} {Bezug}', none), 'Rechnung vom 11/2026'); assert.equal(r('{Bezug}{Bezug}', none), '');
  assert.equal(r('{Datum:JJMMTT}_{Absender}_{Bezug}', { ...none, doc_date: null }), 'Muster Heizung GmbH');
});

test('Prüffehler beim Speichern', () => {
  for (const [tpl, msg] of [['{Quatsch}', /Unbekannter Platzhalter \{Quatsch\}/], ['{Dokumentart} {Absender', /Klammern/], ['{Dokumentart}}', /Klammern/], ['{Betrag:JJ}', /Format/], ['{Zeitraum:MM}', /Format/], ['x'.repeat(301), /zu lang/], ['{Betreff|Foo}', /Unbekannter Platzhalter \{Foo\}/]]) {
    assert.throws(() => templates.validate(tpl), msg, tpl);
  }
  assert.equal(templates.validate('{Datum:JJJJ-MM-TT} {Bezug|Absender:20}'), '{Datum:JJJJ-MM-TT} {Bezug|Absender:20}');
});

test('Dateiname ist Drive-sicher', () => {
  const doc = { ...base, sender_name: 'A/B: "Muster" <GmbH>*?|\\', subject: 'Heiz\tung\u0001__  x', links: [] };
  assert.equal(r('{Absender}_{Betreff}', doc, { file: true }), 'A B Muster GmbH_Heiz ung _ x'); // forbidden → blank, control → blank, runs fold
  assert.doesNotMatch(r('{Absender}{Betreff}', doc, { file: true }), /[\\/:*?"<>|\u0000-\u001f]/);
  assert.equal(r('{Absender}__{Betreff}', { ...base, sender_name: 'A', subject: 'B' }, { file: true }), 'A_B');
  assert.equal(r('{Betreff}', { ...base, subject: 'x'.repeat(400) }, { file: true }).length, 150);
  assert.equal(r('{Bezug}', { ...base, links: [] }, { file: true }), 'Dokument'); // never empty
  assert.equal(filing.fileName({ ...base, subject: 'x'.repeat(400), doc_date: null }, 'pdf').length <= 154, true);
});

// the former fixed rules (copied from lib/title.js and lib/filing.js before they were removed), only for this comparison
const oldClean = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();
const ORDER = ['unit', 'building', 'contract', 'contact'];
// since 26.12.12 the statements, minutes and invitations of a property carry the year instead of an administrator's number
const PAPERS = ['hoa_statement', 'heating_costs', 'operating_costs', 'business_plan', 'meeting_minutes', 'meeting_invitation'];
function oldTitle(input) {
  const paper = input.main_cat === 'immobilien' && PAPERS.includes(input.doc_type);
  const meeting = paper && input.doc_type.startsWith('meeting_');
  const year = String((input.period_to || input.period_from || '').slice(0, 4) || input.tax_year || (input.doc_date || input.received_at || '').slice(0, 4));
  const doc = paper ? { ...input, invoice_no: meeting ? year : '', contract_no: '' } : input;
  const type = docTypes.get(doc.main_cat, doc.doc_type); const subject = String(doc.subject || '').trim();
  if (type && docTypes.isInvoice(type.code) && subject) return subject.slice(0, 200);
  const yearOf = (d) => String((d.period_to || d.period_from || '').slice(0, 4) || d.tax_year || '');
  const number = String(doc.invoice_no || doc.contract_no || (type?.period_kind === 'year' ? yearOf(doc) : '') || '').trim();
  const link = ORDER.map((k) => (doc.links || []).find((l) => l.kind === k && l.label)).find(Boolean);
  const ref = link?.label || subject || String(doc.sender_name || '').trim();
  const head = [type?.label || 'Dokument', number].filter(Boolean).join(' ');
  return (ref ? `${head} – ${ref}` : head).slice(0, 200);
}
function oldFileName(d, ext = 'pdf') {
  const place = ((d.links || []).find((l) => l.kind === 'unit' && l.label) || (d.links || []).find((l) => l.kind === 'building' && l.label))?.label || '';
  const day = (d.doc_date || String(d.received_at || '').slice(0, 10) || '').replace(/-/g, '').slice(2);
  const what = oldClean([docTypes.labelOf(d.main_cat, d.doc_type), d.invoice_no].filter(Boolean).join(' ')) || oldClean(d.title);
  const parts = [day, oldClean(d.sender_name).slice(0, 60), what.slice(0, 60), oldClean(place).slice(0, 80)].filter(Boolean);
  return `${parts.join('_') || 'Dokument'}.${ext}`.slice(0, 200);
}

test('Startvorlagen ergeben dasselbe wie die früheren festen Regeln', () => {
  const variants = [
    {}, { subject: '' }, { invoice_no: '', subject: '' }, { invoice_no: '', contract_no: 'KV 4711', subject: '' }, { links: [] }, { links: [], subject: '', sender_name: '' }, { sender_name: 'A/B: GmbH', links: [{ kind: 'unit', label: 'WE 10, Haus "A"' }] },
    { links: [{ kind: 'contract', label: 'Krankenversicherung' }, { kind: 'contact', label: 'Erika Mustermann' }], subject: '' }, { links: [{ kind: 'contact', label: 'Erika Mustermann' }], subject: '' },
    { links: [{ kind: 'building', label: 'Haus B' }], subject: '' }, { period_from: '2025-01-01', period_to: '2025-12-31', tax_year: 2024 }, { period_from: '2025-03-01', period_to: null, tax_year: 2024, invoice_no: '' }, { period_from: null, period_to: null, tax_year: 2023, invoice_no: '', contract_no: '' },
    { doc_date: null, received_at: '2026-12-01T10:00:00Z' }, { doc_date: null, received_at: null }, { sender_name: 'S'.repeat(75), links: [{ kind: 'unit', label: 'U'.repeat(90) }] }, { subject: 'y'.repeat(260), invoice_no: '' }, { sender_name: '' },
  ];
  let n = 0;
  for (const t of docTypes.SEED) {
    for (const v of variants) {
      const d = { ...base, main_cat: t[0], doc_type: t[1], ...v }; n += 1;
      assert.equal(title(d), oldTitle(d), `Titel ${t[0]}/${t[1]} ${JSON.stringify(v)}`);
      assert.equal(filing.fileName(d), oldFileName(d).replace(/^(.{150}).*\.pdf$/, (m, stem) => `${stem.trim()}.pdf`), `Dateiname ${t[0]}/${t[1]} ${JSON.stringify(v)}`);
    }
  }
  const noType = { ...base, doc_type: '', links: [], subject: '' }; assert.equal(title(noType), oldTitle(noType)); // no type: „Dokument“
  for (const v of variants.filter((x) => x.doc_type === '')) { const d = { ...base, main_cat: 'immobilien', ...v }; assert.equal(title(d), oldTitle(d)); assert.equal(filing.fileName(d), oldFileName(d), 'ohne Dokumentart'); }
  assert.equal(filing.fileName({ ...base, doc_type: '', title: '', links: [] }), '261103_Muster Heizung GmbH_R-77.pdf'); // the separator stays an underscore
  assert.equal(r('{Absender}', { ...base, sender_name: 'Müller e.K.' }), 'Müller e.K.'); assert.equal(r('{Dokumentart} – {Bezug}', { ...base, links: [{ kind: 'unit', label: 'Str.' }] }), 'Rechnung – Str.'); // punctuation of a value stays
  assert.ok(n > 800);
  assert.equal(nameTemplates.resolve('immobilien', 'invoice').title_tpl.from, 'Dokumentart'); assert.equal(nameTemplates.resolve('immobilien', 'correspondence').title_tpl.from, 'Standard');
});

test('Ebenen: genaueste gesetzte Ebene je Feld, Erben, Prüfung vor dem Speichern', () => {
  const db = getDb(); const lv = (c, t) => nameTemplates.resolve(c, t);
  assert.equal(lv('gesundheit', 'prescription').file_tpl.value, nameTemplates.BUILTIN.file_tpl);
  nameTemplates.save('category', 'gesundheit', { file_tpl: '{Datum:JJJJ}_{Dokumentart}' }, 'a@beispiel.de');
  assert.deepEqual([lv('gesundheit', 'prescription').file_tpl.value, lv('gesundheit', 'prescription').file_tpl.from], ['{Datum:JJJJ}_{Dokumentart}', 'Kategorie']);
  assert.equal(lv('gesundheit', 'prescription').title_tpl.from, 'Standard'); // per field
  nameTemplates.save('doc_type', 'gesundheit/prescription', { title_tpl: 'Rezept {Datum:MM/JJJJ}' }, 'a@beispiel.de');
  assert.equal(lv('gesundheit', 'prescription').title_tpl.from, 'Dokumentart'); assert.equal(lv('gesundheit', 'prescription').file_tpl.from, 'Kategorie');
  assert.equal(nameTemplates.resolve('gesundheit', 'prescription', { scope: 'doc_type', key: 'gesundheit/prescription' }).title_tpl.from, 'Standard'); // what it would inherit
  assert.throws(() => nameTemplates.save('doc_type', 'gesundheit/prescription', { title_tpl: '{Nope}' }, 'x'), /Unbekannter Platzhalter/);
  assert.equal(nameTemplates.rowOf('doc_type', 'gesundheit/prescription').title_tpl, 'Rezept {Datum:MM/JJJJ}'); // nothing saved
  assert.throws(() => nameTemplates.save('category', 'gibtsnicht', { title_tpl: 'x' }, 'x'), /Ebene unbekannt/); assert.throws(() => nameTemplates.save('doc_type', 'gesundheit/policy', { title_tpl: 'x' }, 'x'), /Ebene unbekannt/);
  nameTemplates.save('doc_type', 'gesundheit/prescription', { title_tpl: null }, 'x'); assert.equal(nameTemplates.rowOf('doc_type', 'gesundheit/prescription'), null); // both empty: the row goes
  nameTemplates.save('category', 'gesundheit', { file_tpl: '' }, 'x'); assert.equal(db.prepare("SELECT count(*) AS n FROM name_templates WHERE scope = 'category'").get().n, 0);
  nameTemplates.save('default', '', { title_tpl: null }, 'x'); assert.equal(lv('steuern', 'correspondence').title_tpl.value, nameTemplates.BUILTIN.title_tpl); // the standard falls back to the built-in value
});

const owner = 'admin@beispiel.de';
const filed = (n, extra = {}) => { drive[`T${n}`] = { name: `alt${n}.pdf` }; return documents.create({ drive_id: `T${n}`, status: 'filed', file_name: `alt${n}.pdf`, main_cat: 'immobilien', doc_type: 'correspondence', sender_name: 'Muster Heizung GmbH', doc_date: '2026-11-03', ...extra }, owner); };

test('Übernehmen: Titel und Dateinamen, von Hand Gesetztes bleibt, höchstens 25 je Aufruf', async () => {
  const a = filed(1); const b = filed(2, { file_name_manual: 1, file_name: 'mein-name.pdf' }); const c = filed(3); documents.update(c.id, { title: 'Mein Titel' });
  const d = documents.create({ drive_id: 'T4', status: 'new', file_name: 'scan.pdf', main_cat: 'immobilien', doc_type: 'correspondence', sender_name: 'Muster Heizung GmbH', doc_date: '2026-11-03' }, owner);
  nameTemplates.save('category', 'immobilien', { title_tpl: 'Brief {Absender}', file_tpl: '{Datum:JJJJ-MM-TT}_{Absender}' }, owner);
  assert.deepEqual(nameApply.impact('category', 'immobilien'), { titles: 3, files: 2 }); // a, b (title), d (title) | a, c (files); c's title and b's name are hand-made
  assert.deepEqual(nameApply.impact('doc_type', 'immobilien/invoice'), { titles: 0, files: 0 });
  calls.length = 0;
  const res = await nameApply.apply('category', 'immobilien', 0);
  assert.deepEqual([res.changed, res.failed, res.remaining], [4, 0, 0]);
  const got = (x) => documents.get(x.id);
  assert.equal(got(a).title, 'Brief Muster Heizung GmbH'); assert.equal(got(a).file_name, '2026-11-03_Muster Heizung GmbH.pdf'); assert.equal(drive.T1.name, '2026-11-03_Muster Heizung GmbH.pdf');
  assert.equal(got(b).title, 'Brief Muster Heizung GmbH'); assert.equal(got(b).file_name, 'mein-name.pdf'); assert.equal(drive.T2.name, 'alt2.pdf');
  assert.equal(got(c).title, 'Mein Titel'); assert.equal(got(c).file_name, '2026-11-03_Muster Heizung GmbH.pdf');
  assert.equal(got(d).title, 'Brief Muster Heizung GmbH'); assert.equal(got(d).file_name, 'scan.pdf'); assert.equal(drive.T4, undefined); // not filed yet: named when it is filed
  assert.equal(calls.filter(([n]) => n === 'google_drive_move_file').length, 0); // never moves
  assert.deepEqual(nameApply.impact('category', 'immobilien'), { titles: 0, files: 0 });
  for (let i = 10; i < 65; i += 1) filed(i); // 55 more, titles and names are of the former template
  nameTemplates.save('category', 'immobilien', { title_tpl: 'Schreiben {Absender}', file_tpl: '{Datum:JJMMTT}_{Absender}' }, owner);
  drive.T64.name = 'x'; delete drive.T64; // one of them cannot be renamed in Drive: counted, the run goes on
  const first = await nameApply.apply('category', 'immobilien', 0); assert.equal(first.changed, 25); assert.equal(first.remaining, 34);
  let after = first.last; let changed = first.changed; let failed = first.failed; let remaining = first.remaining;
  while (remaining > 0) { const n = await nameApply.apply('category', 'immobilien', after); after = n.last; changed += n.changed; failed += n.failed; remaining = n.remaining; }
  assert.deepEqual([changed, failed], [59, 1]); // every title; the file of the one stays
  assert.equal(documents.get(a.id).title, 'Schreiben Muster Heizung GmbH');
  nameTemplates.save('category', 'immobilien', { title_tpl: null, file_tpl: null }, owner);
});

test('API: Ebenen, Vorschau, Speichern, Übernehmen (nur Admin, gleiche Herkunft)', async () => {
  const all = await json('/api/name-templates');
  assert.ok(all.placeholders.some((p) => p.name === 'Rechnungsnummer')); assert.equal(all.levels[0].scope, 'default'); assert.equal(all.levels.find((l) => l.key === 'immobilien/invoice').own.title_tpl.startsWith('{Betreff} ||'), true);
  assert.equal(all.levels.find((l) => l.key === 'immobilien').inherits.title_tpl.from, 'Standard');
  const p = await json('/api/name-templates/preview', { method: 'POST', body: { scope: 'category', key: 'immobilien', title_tpl: '{Dokumentart}: {Absender}', file_tpl: '{Nummer}_{Absender}' } });
  assert.equal(p.sample, false); assert.match(p.document.number, /^D\d{6}$/); assert.match(p.title, /^[^:]+: Muster Heizung GmbH$/); assert.match(p.file, /^D\d{6}_Muster Heizung GmbH\.pdf$/);
  const sample = await json('/api/name-templates/preview', { method: 'POST', body: { scope: 'category', key: 'steuern', title_tpl: '{Absender} – {Datum:JJJJ}' } });
  assert.equal(sample.sample, true); assert.equal(sample.title, 'Muster Heizung GmbH – 2026'); assert.match(sample.file, /pdf$/); // no document in the category: made-up data, inherited file template
  const bad = await json('/api/name-templates/preview', { method: 'POST', body: { scope: 'default', key: '', title_tpl: '{Foo}' } }); assert.match(bad.titleError, /Foo/); assert.ok(bad.file);
  await assert.rejects(json('/api/name-templates', { method: 'PUT', body: { scope: 'default', key: '', title_tpl: '{Foo}' } }), /Unbekannter Platzhalter/);
  await assert.rejects(json('/api/name-templates', { method: 'PUT', body: { scope: 'category', key: 'nix', title_tpl: 'x' } }), /Ebene unbekannt/);
  const put = await json('/api/name-templates', { method: 'PUT', body: { scope: 'category', key: 'immobilien', title_tpl: 'Immo {Absender}' } }); assert.equal(put.own.title_tpl, 'Immo {Absender}');
  const impact = await json('/api/name-templates/impact?scope=category&key=immobilien'); assert.ok(impact.titles > 0);
  const done = await json('/api/name-templates/apply', { method: 'POST', body: { scope: 'category', key: 'immobilien' } }); assert.equal(done.changed, 25); assert.ok(done.remaining > 0); // 25 per call, the caller goes on after `last`
  let rest = done; while (rest.remaining > 0) rest = await json('/api/name-templates/apply', { method: 'POST', body: { scope: 'category', key: 'immobilien', after: rest.last } });
  assert.equal(rest.remaining, 0);
  assert.equal((await json('/api/name-templates/impact?scope=category&key=immobilien')).titles, 0);
  assert.equal((await fx.t.call('/api/name-templates', { ...fx.A, method: 'PUT', body: { scope: 'default', key: '' }, headers: { origin: 'http://evil.example' } })).status, 403);
  await json('/api/name-templates', { method: 'PUT', body: { scope: 'category', key: 'immobilien', title_tpl: null } });
});

test('Dateiname von Hand: festgesetzt, in Drive umbenannt, leeren gibt ihn an die Vorlage zurück', async () => {
  const x = filed(80); drive.T80 = { name: 'alt80.pdf' };
  const set = await json(`/api/documents/${x.number}`, { method: 'PATCH', body: { file_name: 'Mein: Name' } });
  assert.equal(set.file_name, 'Mein Name.pdf'); assert.equal(set.file_name_manual, 1); assert.equal(drive.T80.name, 'Mein Name.pdf');
  await json(`/api/documents/${x.number}`, { method: 'PATCH', body: { file_name_manual: 0 } }); assert.equal(documents.get(x.id).file_name_manual, 1); // not settable by itself
  const back = await json(`/api/documents/${x.number}`, { method: 'PATCH', body: { file_name: '' } });
  assert.equal(back.file_name_manual, 0); assert.equal(back.file_name, filing.fileName(documents.get(x.id))); assert.equal(drive.T80.name, back.file_name);
  assert.equal((await nameApply.setByHand({ ...documents.get(x.id), status: 'new', file_name: 'scan.PDF' }, 'neu')).file_name, 'neu.PDF'); // extension kept
});

test('Dateiname: echte Endung bleibt, Fehler vor Drive, Drive und Datenbank laufen nie auseinander', async () => {
  const x = filed(90); drive.T90 = { name: 'alt90.pdf' }; const cur = documents.get(x.id);
  assert.equal((await nameApply.setByHand(cur, 'Mein Name.pdf')).file_name, 'Mein Name.pdf'); assert.equal((await nameApply.setByHand(cur, 'Mein Name.PDF')).file_name, 'Mein Name.pdf');
  assert.equal((await nameApply.setByHand(cur, 'Version 1.5')).file_name, 'Version 1.5.pdf'); assert.equal((await nameApply.setByHand(cur, 'x.jpg')).file_name, 'x.jpg.pdf'); // only the real extension is dropped when typed
  assert.equal(filing.withExt('scan.jpg', 'pdf'), 'scan.pdf'); assert.equal(filing.withExt('scan', 'pdf'), 'scan.pdf'); assert.equal(filing.withExt('a.b.jpeg', 'pdf'), 'a.b.pdf');
  drive.T90.name = 'alt90.pdf'; const real = documents.fields; calls.length = 0; documents.fields = () => { throw new Error('Spalten ungültig'); };
  try {
    await assert.rejects(nameApply.setByHand(documents.get(x.id), 'Anders'), /Spalten/); assert.equal(drive.T90.name, 'alt90.pdf'); // not renamed in Drive
    nameTemplates.save('default', '', { file_tpl: '{Absender}_{Nummer}' }, owner);
    const res = await nameApply.apply('doc_type', 'immobilien/correspondence', x.id - 1); assert.ok(res.failed >= 1); assert.equal(drive.T90.name, 'alt90.pdf');
    assert.equal(calls.filter(([n]) => n === 'google_drive_rename_file').length, 0);
  } finally { documents.fields = real; nameTemplates.save('default', '', { file_tpl: null }, owner); }
});

test('Vorlagen: Format nur aus Datumsbausteinen, Kürzung ab 1, Zeichen statt Bytes', () => {
  for (const tpl of ['{Datum:abc}', '{Datum:JJJJ?}', '{Absender:0}', '{Absender:1000}']) assert.throws(() => templates.validate(tpl), /Format/, tpl);
  assert.equal(r('{Datum:JJ.MM.TT}'), '26.11.03'); assert.equal(r('{Datum:JJJJ_MM}'), '2026_11');
  assert.equal(r('{Absender:3}', { ...base, sender_name: '😀😀😀😀' }), '😀😀😀'); // not a half character
  assert.equal(r('{Dokumentart|"x"}', { ...base, doc_type: '' }), 'x');
});
