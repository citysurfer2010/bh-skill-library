'use strict';
/** Invoice kinds and claims (21.12.2026): Krankenkasse → PKV + Beihilfe, people with shares, status with days. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-claims-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
getDb();
const kinds = require('../lib/invoice-kinds');
const claims = require('../lib/claims');
const payments = require('../lib/payments');
const extract = require('../lib/payment-extract');

const make = (o) => payments.create({ source: 'manual', payee: 'Zahnarztpraxis Dr. Beispiel', amount_cents: 100000, invoice_no: `Z-${Math.random()}`, ...o }, 'erika@beispiel.de').id;

test('kinds are data: Krankenkasse with PKV and Beihilfe, found by keywords', () => {
  const med = kinds.all().find((k) => k.code === 'medical');
  assert.deepEqual([med.label, med.targets.map((t) => t.code)], ['Krankenkasse', ['pkv', 'beihilfe']]);
  assert.equal(kinds.byKeywords('Liquidation nach GOZ, Patientin Erika'), 'medical');
  assert.equal(kinds.byKeywords('Stadtwerke Musterstadt, Abschlag Strom'), '');
  // a new kind is a row, not code
  getDb().prepare("INSERT INTO invoice_kinds (code, label, hint, keywords) VALUES ('craft', 'Handwerker § 35a', 'craftsmen', 'handwerker|malerbetrieb')").run();
  getDb().prepare("INSERT INTO claim_targets (code, kind, label) VALUES ('tax', 'craft', 'Steuererklärung')").run();
  assert.equal(kinds.byKeywords('Malerbetrieb Muster'), 'craft');
  assert.match(kinds.promptLines(), /"craft" = craftsmen/);
});

test('an invoice of a kind gets its claims; another kind swaps open ones, handed-in ones stay', () => {
  const id = make({ kind: 'medical', person: 'Erika Mustermann' });
  assert.deepEqual(claims.claimsOf(id).items.map((c) => [c.target, c.status]), [['pkv', 'open'], ['beihilfe', 'open']]);
  claims.setClaim(id, 'pkv', { status: 'submitted', submitted_on: '2026-12-21', reference: 'AZ 1' });
  payments.update(id, { kind: 'craft' });
  assert.deepEqual(claims.claimsOf(id).items.map((c) => c.target).sort(), ['pkv', 'tax']);
  payments.update(id, { kind: '' });
  assert.deepEqual(claims.claimsOf(id).items.map((c) => c.target), ['pkv'], 'the handed-in claim happened, it stays');
  assert.throws(() => payments.update(id, { kind: 'gibtsnicht' }), /Art unbekannt/);
});

test('people with shares: expected refund and own part, settled refunds count as they are', () => {
  const erika = claims.savePerson({ name: 'Erika Mustermann', aliases: 'E. Mustermann', shares: { beihilfe: 50, pkv: 50 } });
  assert.deepEqual(erika.shares, { beihilfe: 50, pkv: 50 });
  assert.throws(() => claims.savePerson({ name: 'X', shares: { pkv: 120 } }), /0 bis 100/);
  const id = make({ kind: 'medical', person: 'E. Mustermann', amount_cents: 40000 });
  let c = claims.claimsOf(id);
  assert.equal(c.person.name, 'Erika Mustermann'); assert.deepEqual(c.items.map((x) => x.expected_cents), [20000, 20000]); assert.equal(c.own_cents, 0);
  claims.setClaim(id, 'beihilfe', { status: 'settled', refund_cents: 18000 });
  c = claims.claimsOf(id);
  const aid = c.items.find((x) => x.target === 'beihilfe');
  assert.equal(aid.submitted_on, new Date().toISOString().slice(0, 10), 'settled without a hand-in day gets today');
  assert.equal(c.own_cents, 2000, '400 − 180 − 200 expected');
  claims.setClaim(id, 'pkv', { status: 'rejected' }); assert.equal(claims.claimsOf(id).own_cents, 22000);
  claims.setClaim(id, 'pkv', { status: 'open' }); assert.equal(claims.claimsOf(id).items.find((x) => x.target === 'pkv').submitted_on, null);
  assert.throws(() => claims.setClaim(id, 'pkv', { status: 'weg' }), /Status/);
  assert.throws(() => claims.setClaim(id, 'pkv', { refund_on: '21.12.2026' }), /JJJJ-MM-TT/);
});

test('list per kind: todo, waiting, done', () => {
  const l = claims.list('medical', 'all');
  assert.equal(l.counts.all, l.counts.todo + l.counts.waiting + l.counts.done);
  assert.ok(claims.list('medical', 'todo').items.every((x) => x.items.some((c) => c.status === 'open')));
});

test('reading: the model names kind and patient; a dentist without the model still counts', () => {
  const n = extract.normalize('{"payee":"Praxis Dr. Muster","amount":"84,20","kind":"medical","person":"Max Mustermann"}');
  assert.deepEqual([n.fields.kind, n.fields.person], ['medical', 'Max Mustermann']);
  assert.equal(extract.normalize('{"payee":"Zahnarztpraxis Muster","kind":"nonsense"}').fields.kind, 'medical');
  assert.equal(extract.normalize('{"payee":"Stadtwerke"}').fields.kind, null);
  // Verwendungszweck names the patient, else the topic
  assert.equal(n.fields.reference, 'Max Mustermann');
  assert.equal(extract.normalize('{"invoice_no":"Z-9","person":"Erika Mustermann"}').fields.reference, 'Rechnung Z-9, Erika Mustermann');
  assert.equal(extract.normalize('{"reference":"KD 4711","topic":"Stromabschlag"}').fields.reference, 'KD 4711, Stromabschlag');
  assert.equal(extract.normalize('{"reference":"RE 1 Erika Mustermann","person":"Erika Mustermann"}').fields.reference, 'RE 1 Erika Mustermann');
  assert.equal(extract.purpose('x'.repeat(140), 'Max').length, 140);
  // property invoices name the flat; one of ours is written the way the app knows it and linked
  getDb().prepare("INSERT OR IGNORE INTO estate_units (unit_key, address, unit) VALUES ('39104, Musterstadt, Beispielstraße 3a – WE 10', '39104, Musterstadt, Beispielstraße 3a', 'WE 10')").run();
  const h = extract.normalize('{"invoice_no":"H-1","topic":"Heizungswartung","property":"Wohnung 10, Beispielstraße 3a, Musterstadt"}').fields;
  assert.deepEqual([h.reference, h.unit_key], ['Rechnung H-1, Heizungswartung, WE 10, Beispielstraße 3a, Musterstadt', '39104, Musterstadt, Beispielstraße 3a – WE 10']);
  const o = extract.normalize('{"invoice_no":"H-2","property":"Haus am See 1, Irgendwo"}').fields;
  assert.deepEqual([o.reference, o.unit_key], ['Rechnung H-2, Haus am See 1, Irgendwo', null]);
});

test('a patient set later moves into the Verwendungszweck, a changed patient replaces the old one', () => {
  const id = make({ kind: 'medical', reference: 'Rechnung Z-77' });
  payments.update(id, { person: 'Erika Mustermann' }); assert.equal(payments.get(id).reference, 'Rechnung Z-77, Erika Mustermann');
  payments.update(id, { person: 'Max Mustermann' }); assert.equal(payments.get(id).reference, 'Rechnung Z-77, Max Mustermann');
  payments.update(id, { person: 'Erika Mustermann', reference: 'Von Hand' }); assert.equal(payments.get(id).reference, 'Von Hand');
});

test('page API: kinds with open count, claims, people; finance rights and same origin', async () => {
  const t = await startApp(); const A = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: '' } };
  try {
    A.headers.origin = t.base;
    const k = await (await t.call('/api/invoice-kinds', A)).json(); assert.ok(k.kinds.find((x) => x.code === 'medical').todo >= 1);
    const l = await (await t.call('/api/claims?kind=medical&view=all', A)).json(); assert.equal(l.kindInfo.person_label, 'Patient');
    assert.equal((await t.call('/api/claims?kind=nope', A)).status, 404);
    const id = l.items[0].id;
    const r = await t.call(`/api/claims/${id}/beihilfe`, { ...A, method: 'PATCH', body: { status: 'submitted', submitted_on: '2026-12-20' } });
    assert.equal((await r.json()).items.find((c) => c.target === 'beihilfe').status, 'submitted');
    assert.equal((await t.call(`/api/claims/${id}/beihilfe`, { ...A, method: 'PATCH', body: { status: 'open' }, headers: { origin: 'https://boese.beispiel.de' } })).status, 403);
    const p = await (await t.call('/api/claim-people', { ...A, method: 'POST', body: { name: 'Max Mustermann', shares: { pkv: 30, beihilfe: 70 } } })).json();
    assert.equal(p.shares.beihilfe, 70);
    assert.equal((await t.call('/api/claim-people', { as: 'gast@beispiel.de', role: 'user' })).status, 403);
    const view = await (await t.call(`/api/payments/${id}`, A)).json(); assert.ok(Array.isArray(view.claims.items));
  } finally { await t.close(); }
});

test('once at the upgrade: invoices already there get their kind by keywords', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-up-'));
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(path.join(dir, 'app.db'));
  old.exec(`CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL DEFAULT 'open', payee TEXT NOT NULL DEFAULT '', iban TEXT NOT NULL DEFAULT '', bic TEXT NOT NULL DEFAULT '', amount_cents INTEGER, reference TEXT NOT NULL DEFAULT '', invoice_no TEXT NOT NULL DEFAULT '', due_on TEXT, invoice_on TEXT, sender TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, source_ref TEXT, source_title TEXT NOT NULL DEFAULT '', source_url TEXT, file_name TEXT, file_mime TEXT, file_path TEXT, note TEXT NOT NULL DEFAULT '', uncertain TEXT NOT NULL DEFAULT '[]', paid_on TEXT, paid_by TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO payments (payee, source, source_title, created_by, created_at, updated_at) VALUES ('Zahnarztpraxis GWW 14', 'mail', 'Fwd: Zahnarztrechnung', 'x', 'x', 'x'), ('Stadtwerke', 'mail', 'Ihre Rechnung', 'x', 'x', 'x');`);
  old.close();
  const { execFileSync } = require('node:child_process');
  const out = execFileSync(process.execPath, ['-e', `const {getDb}=require(${JSON.stringify(path.join(__dirname, '../lib/db'))});const d=getDb();console.log(JSON.stringify(d.prepare('SELECT id, kind FROM payments ORDER BY id').all().map(r=>r.kind)), d.prepare('SELECT count(*) n FROM claims').get().n)`], { env: { ...process.env, DATA_DIR: dir, NODE_NO_WARNINGS: '1' } }).toString().trim();
  assert.equal(out, '["medical",null] 2');
});
