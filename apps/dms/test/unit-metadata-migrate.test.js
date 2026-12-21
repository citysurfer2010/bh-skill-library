'use strict';
/** The takeover of a database of the first version (docs/METADATA.md, 21.12.2026): old rows keep type, category, references, title and flags. Data made up. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-migrate-'));
process.env.DATA_DIR = dir;
const { DB_PATH } = require('../lib/config');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const old = new DatabaseSync(DB_PATH);
old.exec(`
  CREATE TABLE categories (code TEXT PRIMARY KEY, label TEXT NOT NULL, parent TEXT REFERENCES categories(code) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, hint TEXT NOT NULL DEFAULT '');
  INSERT INTO categories (code, label, parent) VALUES ('immobilien', 'Immobilien', NULL), ('hausgeld', 'Hausgeldabrechnung', 'immobilien'), ('haushalt', 'Haushalt und Verträge', NULL), ('h_energie', 'Strom', 'haushalt'),
    ('gesundheit', 'Gesundheit', NULL), ('g_arzt', 'Arzt', 'gesundheit'), ('meine_kat', 'Von Hand', NULL), ('mein_unter', 'Von Hand unten', 'immobilien'), ('mein_haushalt', 'Von Hand unter Haushalt', 'haushalt');
  CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, owner TEXT NOT NULL, drive_id TEXT NOT NULL UNIQUE, drive_url TEXT NOT NULL DEFAULT '', original_id TEXT, file_name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', size_bytes INTEGER,
    folder_id TEXT, folder_path TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'drive_inbox', source_ref TEXT, status TEXT NOT NULL DEFAULT 'new', problem TEXT NOT NULL DEFAULT '', tries INTEGER NOT NULL DEFAULT 0,
    main_cat TEXT REFERENCES categories(code) ON DELETE SET NULL, sub_cat TEXT REFERENCES categories(code) ON DELETE SET NULL, doc_type TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '', sender_iban TEXT NOT NULL DEFAULT '', creditor TEXT NOT NULL DEFAULT '', doc_date TEXT, received_at TEXT NOT NULL, due_on TEXT, invoice_no TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'EUR',
    net_cents INTEGER, tax_cents INTEGER, gross_cents INTEGER, tax_rate REAL, labor_cents INTEGER, property TEXT NOT NULL DEFAULT '', contract TEXT NOT NULL DEFAULT '', contract_no TEXT NOT NULL DEFAULT '', payment_id INTEGER, person TEXT NOT NULL DEFAULT '',
    text_excerpt TEXT NOT NULL DEFAULT '', uncertain TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  ALTER TABLE documents ADD COLUMN property_key TEXT NOT NULL DEFAULT ''; ALTER TABLE documents ADD COLUMN property_label TEXT NOT NULL DEFAULT '';
  CREATE INDEX idx_documents_property ON documents(property_key);
`);
const ins = old.prepare("INSERT INTO documents (number, owner, drive_id, main_cat, sub_cat, doc_type, title, doc_date, property_key, property_label, creditor, payment_id, contract, received_at, created_at, updated_at) VALUES (?, 'a@beispiel.de', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-01-02T10:00:00Z', 'x', 'x')");
ins.run('D000001', 'd1', 'immobilien', 'hausgeld', 'Abrechnung', 'Hausgeld 2024', '2025-03-01', 'P1', '01 Musterstraße 3a WE 27', 'C000007', 42, 'V000003');
ins.run('D000002', 'd2', 'haushalt', 'h_energie', 'Rechnung', '', '2026-02-01', '', '', 'Kreditor Name', null, '');
ins.run('D000003', 'd3', 'gesundheit', 'g_arzt', 'Rechnung', 'Arztrechnung Erika', '2026-03-01', '', '', '', null, '');
old.prepare("INSERT INTO documents (number, owner, drive_id, main_cat, property, person, received_at, created_at, updated_at) VALUES ('D000005', 'a@beispiel.de', 'd5', 'immobilien', 'Musterstraße 3a WE 27', 'Erika Mustermann', 'x', 'x', 'x')").run();
ins.run('D000004', 'd4', 'immobilien', null, 'Mahnung', '', '2026-03-05', '', '', '', null, '');
old.close();

const { getDb, closeDb } = require('../lib/db');
const documents = require('../lib/documents');

test('Datenübernahme: Art, Kategorie, Bezüge, Titel, Vertraulich und Aufbewahrung bleiben erhalten', () => {
  const db = getDb();
  const a = documents.get('D000001');
  assert.deepEqual([a.main_cat, a.doc_type, a.title, a.title_manual, a.sender_contact], ['immobilien', 'hoa_statement', 'Hausgeld 2024', 1, 'C000007']);
  assert.deepEqual(a.links.map((l) => `${l.kind}:${l.ref}:${l.label}`), ['building:P1:01 Musterstraße 3a WE 27', 'contract:V000003:', 'payment:42:Zahlung 42']);
  assert.equal(a.keep_until, '2035-12-31');
  const b = documents.get('D000002'); assert.deepEqual([b.main_cat, b.doc_type, b.sender_contact, b.title_manual], ['sonstiges_main', 'contract', '', 0]); // a creditor that is no C-number is dropped
  const c = documents.get('D000003'); assert.deepEqual([c.main_cat, c.doc_type, c.confidential], ['gesundheit', 'doctor_invoice', true]); assert.equal(c.keep_until, '2036-12-31');
  assert.equal(documents.get('D000004').doc_type, 'reminder'); // the free-text type of the first version
  assert.ok(!('sub_cat' in a) && !('creditor' in a) && !('property_key' in a));
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'metadata_migrated'").all().length, 1);
  const codes = db.prepare('SELECT code FROM categories').all().map((r) => r.code);
  assert.ok(!codes.includes('hausgeld') && !codes.includes('haushalt') && !codes.includes('g_arzt') && !codes.includes('h_energie')); // the old ones are gone
  assert.ok(codes.includes('meine_kat') && codes.includes('mein_unter')); // what a person made by hand stays
  assert.ok(!db.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_documents_property'").get());
  assert.deepEqual(documents.get('D000005').hints, ['Früher als Immobilie erfasst: Musterstraße 3a WE 27', 'Früher als Person erfasst: Erika Mustermann']); // free text does not vanish
  assert.ok(require('../lib/categories').exists('mein_haushalt')); // a hand-made child of an old main category does not go with it
});

test('Zweiter Start: nichts wird noch einmal übernommen', () => {
  documents.update('D000001', { title: 'Von Hand', doc_type: 'business_plan' });
  closeDb(); getDb();
  assert.deepEqual([documents.get('D000001').title, documents.get('D000001').doc_type], ['Von Hand', 'business_plan']);
});

test('Neue Datenbank: nur das Merkzeichen, keine alten Spalten', () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-fresh-'));
  const c = new DatabaseSync(path.join(fresh, 'x.db')); c.exec('PRAGMA foreign_keys = ON;');
  const mig = require('../lib/legacy-migrate'); c.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE document_links (id INTEGER PRIMARY KEY, document_id INTEGER, kind TEXT, ref TEXT, label TEXT, UNIQUE (document_id, kind, ref)); CREATE TABLE documents (id INTEGER PRIMARY KEY, main_cat TEXT, doc_type TEXT, title TEXT, doc_date TEXT, received_at TEXT, period_to TEXT, tax_year INTEGER)');
  mig.run(c); assert.equal(c.prepare("SELECT count(*) AS n FROM meta WHERE key = 'metadata_migrated'").get().n, 1); c.close();
});
