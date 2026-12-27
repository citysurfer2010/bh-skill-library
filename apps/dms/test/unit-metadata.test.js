'use strict';
/**
 * Metadata of docs/METADATA.md (21.12.2026): document types as data, title rule, references (several per document, filter),
 * retention, content hash, confidentiality, and the migration of an existing database. Data made up.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-meta-'));
process.env.DATA_DIR = dir;
const { getDb } = require('../lib/db');
const documents = require('../lib/documents');
const docTypes = require('../lib/doc-types');
const links = require('../lib/links');
const { title } = require('../lib/title');
const categories = require('../lib/categories');
const { row } = require('../lib/doc-row');
let db;
before(() => { db = getDb(); });

const make = (extra = {}, owner = 'a@beispiel.de') => documents.create({ drive_id: `d${Math.random()}`, main_cat: 'immobilien', doc_type: 'invoice', doc_date: '2026-03-01', ...extra }, owner);

test('Dokumentarten: Startliste als Daten, je Kategorie gültig, Hand-Einträge bleiben', () => {
  const n = db.prepare('SELECT count(*) AS n FROM doc_types').get().n; assert.equal(n, docTypes.SEED.length);
  assert.equal(docTypes.forCategory('immobilien').length, 20); assert.equal(docTypes.forCategory('gesundheit').length, 6);
  assert.equal(docTypes.labelOf('immobilien', 'energy_certificate'), 'Energieausweis');
  assert.ok(docTypes.valid('immobilien', 'hoa_statement')); assert.ok(!docTypes.valid('gesundheit', 'hoa_statement'));
  assert.equal(docTypes.labelOf('steuern', 'tax_assessment'), 'Steuerbescheid'); assert.equal(docTypes.get('gesundheit', 'doctor_invoice').confidential_default, 1);
  db.prepare("INSERT INTO doc_types (category, code, label) VALUES ('immobilien', 'custom_x', 'Eigene Art')").run();
  docTypes.seed(db); assert.equal(docTypes.get('immobilien', 'custom_x').label, 'Eigene Art'); assert.equal(db.prepare('SELECT count(*) AS n FROM doc_types').get().n, n + 1);
  assert.match(docTypes.promptLines(), /immobilien\/hoa_statement = Immobilien: Hausgeldabrechnung/);
  assert.throws(() => documents.update(make().id, { main_cat: 'gesundheit', doc_type: 'hoa_statement' }), /passt nicht/);
  assert.ok(docTypes.isPayable('reminder') && !docTypes.isInvoice('reminder') && docTypes.get('finanzen', 'payslip').confidential_default === 1); // Mahnung goes to finance, Gehaltsabrechnung is confidential
});

test('Bezeichnung: <Dokumentart> [<Nummer>] – <Bezug>, Rechnung = Leistung', () => {
  const unit = { kind: 'unit', label: 'Musterstraße 3a WE 27' };
  assert.equal(title({ main_cat: 'immobilien', doc_type: 'hoa_statement', period_to: '2025-12-31', links: [unit] }), 'Hausgeldabrechnung 2025 – Musterstraße 3a WE 27');
  assert.equal(title({ main_cat: 'immobilien', doc_type: 'invoice', invoice_no: 'R-77', subject: 'Heizungswartung', links: [unit] }), 'Heizungswartung');
  assert.equal(title({ main_cat: 'immobilien', doc_type: 'invoice', invoice_no: 'R-77', links: [unit] }), 'Rechnung R-77 – Musterstraße 3a WE 27'); // no service named
  assert.equal(title({ main_cat: 'versicherung', doc_type: 'policy', contract_no: 'KV 4711', links: [{ kind: 'contract', label: 'Krankenversicherung' }] }), 'Police KV 4711 – Krankenversicherung');
  assert.equal(title({ main_cat: 'steuern', doc_type: 'tax_assessment', tax_year: 2025, sender_name: 'Finanzamt Musterstadt', links: [] }), 'Steuerbescheid 2025 – Finanzamt Musterstadt');
  assert.equal(title({ main_cat: 'familie', doc_type: 'correspondence', links: [] }), 'Schriftverkehr');
  // composed on its own, but a title a person wrote stays
  const d = make({ doc_type: 'hoa_statement', period_to: '2025-12-31', subject: 'x' }); assert.equal(d.title, 'Hausgeldabrechnung 2025 – x');
  documents.addLink(d.id, { kind: 'unit', ref: 'U-27', label: 'Musterstraße 3a WE 27' }); assert.equal(documents.get(d.id).title, 'Hausgeldabrechnung 2025 – Musterstraße 3a WE 27');
  assert.equal(documents.update(d.id, { title: 'Meine Bezeichnung' }).title, 'Meine Bezeichnung');
  assert.equal(documents.update(d.id, { invoice_no: 'A1' }).title, 'Meine Bezeichnung');
  assert.equal(documents.update(d.id, { title: '' }).title, 'Hausgeldabrechnung 2025 – Musterstraße 3a WE 27'); // a number is no part of a statement's title (26.12.12)
});

test('Bezüge: mehrere je Dokument, feste Kennungen, Filter „alles zu Wohnung X“', () => {
  const a = make({ subject: 'A' }); const b = make({ subject: 'B' }); const c = make({ subject: 'C' });
  for (const d of [a, b]) documents.addLink(d.id, { kind: 'unit', ref: 'U-A', label: 'Musterstraße 3a WE A' });
  documents.addLink(a.id, { kind: 'unit', ref: 'U-B', label: 'Musterstraße 3a Bravo' }); documents.addLink(a.id, { kind: 'contact', ref: 'C000008', label: 'Erika Mustermann' });
  documents.addLink(a.id, { kind: 'unit', ref: 'U-A', label: 'Musterstraße 3a WE A (neu)' }); // same link again: no second one
  assert.deepEqual(documents.get(a.id).links.map((l) => `${l.kind}:${l.ref}`), ['unit:U-A', 'unit:U-B', 'contact:C000008']); assert.equal(documents.get(a.id).links[0].label, 'Musterstraße 3a WE A (neu)');
  const ids = (f) => documents.list(f).items.map((d) => d.id).sort();
  assert.deepEqual(ids({ link: 'unit:U-A' }), [a.id, b.id].sort()); assert.deepEqual(ids({ link: 'unit:U-B' }), [a.id]); assert.ok(!ids({ link: 'unit:U-A' }).includes(c.id));
  assert.deepEqual(ids({ link: 'contact:C000008' }), [a.id]); assert.deepEqual(ids({ link: 'unit:NIX' }), []);
  assert.deepEqual(ids({ q: 'Bravo' }), [a.id]); assert.throws(() => documents.list({ link: 'unsinn' }), /Form art:kennung/);
  const p = documents.properties().find((x) => x.key === 'unit:U-A'); assert.equal(p.n, 2);
  assert.throws(() => links.add(a.id, { kind: 'unit', ref: '  ' }), /ohne Kennung/); assert.throws(() => links.add(a.id, { kind: 'contact', ref: 'Erika' }), /Format/);
  assert.throws(() => links.add(a.id, { kind: 'wohnung', ref: 'x' }), /Unbekannte Art/);
  assert.equal(documents.removeLink(a.id, 'unit', 'U-B').links.length, 2);
  // the tax year column and its link stay one
  documents.update(c.id, { tax_year: 2025 }); assert.deepEqual(documents.get(c.id).links, [{ kind: 'tax_year', ref: '2025', label: '' }]);
  documents.update(c.id, { tax_year: 2024 }); assert.deepEqual(documents.get(c.id).links.map((l) => l.ref), ['2024']); documents.update(c.id, { tax_year: null }); assert.deepEqual(documents.get(c.id).links, []);
  assert.throws(() => documents.update(c.id, { tax_year: 99 }), /vierstellig/);
});

test('Felder: Richtung, Steuerverwendung, Zeitraum, Vertraulich-Vorgabe', () => {
  const d = make({ main_cat: 'gesundheit', doc_type: 'doctor_invoice' });
  assert.equal(d.direction, 'in'); assert.equal(d.confidential, true); assert.equal(make({ doc_type: 'invoice' }).confidential, false);
  assert.equal(documents.update(d.id, { direction: 'out', tax_use: 'krankheit', period_from: '2026-01-01', period_to: '2026-03-31', tax_year: 2026 }).tax_use, 'krankheit');
  assert.throws(() => documents.update(d.id, { direction: 'sideways' }), /Richtung/); assert.throws(() => documents.update(d.id, { tax_use: 'erfunden' }), /Steuerverwendung/);
  assert.throws(() => documents.update(d.id, { period_to: '1.3.2026' }), /JJJJ-MM-TT/);
  // the preset follows a change of the type as long as the person did not decide
  const e = make({ main_cat: 'sonstiges_main', doc_type: 'invoice' }); assert.equal(e.confidential, false);
  assert.equal(documents.update(e.id, { main_cat: 'gesundheit', doc_type: 'prescription' }).confidential, true);
  assert.equal(documents.update(e.id, { confidential: false }).confidential, false); assert.equal(documents.update(e.id, { doc_type: 'medical_report' }).confidential, false);
});

test('Aufbewahrung: keep_until aus Dokumentart und Datum', () => {
  assert.equal(make({ doc_type: 'invoice', doc_date: '2026-03-01' }).keep_until, '2036-12-31');
  assert.equal(make({ doc_type: 'hoa_statement', doc_date: '2026-11-20', period_to: '2025-12-31' }).keep_until, '2035-12-31'); // from the year of the period
  assert.equal(make({ main_cat: 'steuern', doc_type: 'tax_assessment', doc_date: '2026-05-01', tax_year: 2025 }).keep_until, '2035-12-31');
  assert.equal(make({ doc_type: 'purchase_contract' }).keep_until, null); // unlimited
  assert.equal(make({ doc_type: 'rental_agreement', period_from: '2020-01-01' }).keep_until, null); // contract without an end
  const r = make({ doc_type: 'rental_agreement', period_to: '2026-06-30' }); assert.equal(r.keep_until, '2029-06-30');
  assert.equal(documents.update(r.id, { period_to: '2027-01-31' }).keep_until, '2030-01-31');
  assert.equal(documents.update(r.id, { doc_type: 'purchase_contract' }).keep_until, null);
});

test('Gleiche Datei: Hash findet das Dokument, Hinweis nur einmal', () => {
  const d = make({ content_hash: 'ab'.repeat(32) });
  assert.equal(documents.byHash('ab'.repeat(32), 'a@beispiel.de').id, d.id); assert.equal(documents.byHash('cd'.repeat(32), 'a@beispiel.de'), null); assert.equal(documents.byHash('', 'a@beispiel.de'), null);
  assert.equal(documents.byHash('ab'.repeat(32), 'other@beispiel.de'), null); // two people filing the same file each get their own
  documents.addHint(d.id, 'Doppelt: kopie.pdf'); documents.addHint(d.id, 'Doppelt: kopie.pdf'); documents.addHint(d.id, 'Doppelt: andere.pdf');
  assert.deepEqual(documents.get(d.id).hints, ['Doppelt: kopie.pdf', 'Doppelt: andere.pdf']);
});

test('Vertraulich: nur Admins und der Eigentümer sehen es, in Liste, Zähler, Bezügen und Detail', () => {
  const admin = { email: 'boss@beispiel.de', role: 'admin' }; const owner = { email: 'owner@beispiel.de', role: 'user' }; const other = { email: 'other@beispiel.de', role: 'user' };
  const hidden = () => documents.list({}, admin).counts.all - documents.list({}, other).counts.all; const before = hidden();
  const secret = make({ main_cat: 'gesundheit', doc_type: 'medical_report', subject: 'Geheim' }, 'owner@beispiel.de');
  documents.addLink(secret.id, { kind: 'unit', ref: 'U-SECRET', label: 'Musterstraße 9' });
  assert.equal(secret.confidential, true);
  assert.ok(documents.get(secret.id, admin)); assert.ok(documents.get(secret.id, owner)); assert.equal(documents.get(secret.id, other), null); assert.ok(documents.get(secret.id)); // the system itself (intake)
  const has = (v) => documents.list({}, v).items.some((d) => d.id === secret.id);
  assert.ok(has(admin) && has(owner) && !has(other));
  assert.ok(documents.list({ link: 'unit:U-SECRET' }, admin).items.length === 1); assert.equal(documents.list({ link: 'unit:U-SECRET' }, other).items.length, 0);
  assert.equal(hidden(), before + 1);
  assert.ok(documents.properties(admin).some((p) => p.key === 'unit:U-SECRET')); assert.ok(!documents.properties(other).some((p) => p.key === 'unit:U-SECRET'));
  assert.equal(documents.list({ q: 'Geheim' }, other).items.length, 0);
  // an extract of a confidential package does not show the package to others
  const part = make({ parent_id: secret.id }); assert.equal(documents.get(part.id, other).parent, null); assert.equal(documents.get(part.id, admin).parent.number, secret.number);
  const pub = make({ subject: 'Paket' }); make({ parent_id: pub.id, main_cat: 'gesundheit', doc_type: 'medical_report' }, 'owner@beispiel.de');
  assert.equal(documents.get(pub.id, admin).children.length, 1); assert.equal(documents.get(pub.id, other).children.length, 0); // children are listed only if visible
});

test('Nebenänderungen: ungültige Art bleibt, nur ein Kategoriewechsel leert sie, Vertraulich bleibt', () => {
  const d = make({ main_cat: 'gesundheit', doc_type: 'doctor_invoice', subject: 'Arzt' });
  db.prepare("UPDATE documents SET doc_type = 'alt' WHERE id = ?").run(d.id); // an old value no list knows
  const t = documents.get(d.id).title;
  const same = documents.update(d.id, { summary: 'nebenbei', main_cat: 'gesundheit' }); assert.equal(same.doc_type, 'alt'); assert.equal(same.title, t); // same category: untouched
  const moved = documents.update(d.id, { main_cat: 'immobilien' }); assert.equal(moved.doc_type, ''); assert.equal(moved.confidential, true); // emptied by the change, flag stays
  assert.ok(!Object.keys(row({ sub_cat: 'x', property: 'x', creditor: 'x', payment_id: 1, person: 'x', contract: 'x', id: 1, uncertain: '[]', hints: '[]' })).some((k) => ['sub_cat', 'property', 'creditor', 'payment_id', 'person', 'contract'].includes(k)));
});

test('Steuerjahr-Bezug: Spalte, Bezug und Aufbewahrung bleiben eins; Package-Bezug geht an die Auszüge', () => {
  const d = make({ main_cat: 'steuern', doc_type: 'tax_assessment', doc_date: '2026-05-01' });
  assert.equal(documents.addLink(d.id, { kind: 'tax_year', ref: '2025' }).keep_until, '2035-12-31'); assert.equal(documents.get(d.id).tax_year, 2025);
  assert.throws(() => documents.addLink(d.id, { kind: 'tax_year', ref: '3000' }), /1990 und 2100/);
  const r = documents.removeLink(d.id, 'tax_year', '2025'); assert.equal(r.tax_year, null); assert.deepEqual(r.links, []); assert.equal(r.keep_until, '2036-12-31');
  const pack = make({ subject: 'Paket' }); const part = make({ parent_id: pack.id, doc_type: 'hoa_statement', period_to: '2025-12-31' });
  documents.addLink(pack.id, { kind: 'unit', ref: 'U-PK', label: 'Musterstraße 3a WE 27' }); documents.addLink(pack.id, { kind: 'contract', ref: 'V000001' });
  assert.deepEqual(documents.get(part.id).links.map((l) => l.ref), ['U-PK']); // a flat passes on, a contract does not
  assert.equal(documents.get(part.id).title, 'Hausgeldabrechnung 2025 – Musterstraße 3a WE 27'); // the extract's title follows the new reference
});

test('Vertraulich: ändern, Bezüge setzen und Dubletten-Hinweis gehen nur mit Sicht', () => {
  const secret = make({ main_cat: 'gesundheit', doc_type: 'medical_report' }, 'owner@beispiel.de'); const other = { email: 'other@beispiel.de', role: 'user' };
  assert.throws(() => documents.update(secret.id, { summary: 'x' }, other), /nicht gefunden/); assert.throws(() => documents.addLink(secret.id, { kind: 'unit', ref: 'U-1' }, other), /nicht gefunden/);
  assert.throws(() => documents.removeLink(secret.id, 'unit', 'U-1', other), /nicht gefunden/); assert.equal(documents.update(secret.id, { summary: 'x' }, { email: 'owner@beispiel.de', role: 'user' }).summary, 'x');
});
