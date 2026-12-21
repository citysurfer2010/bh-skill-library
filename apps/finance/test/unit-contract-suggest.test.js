'use strict';
/** Contract suggestions (26.12.11): rhythm, amount, active, persons, dismissed, flats, tax return, apply. Invented data, LLM and gateway mocked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-suggest-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
const suggest = require('../lib/contract-suggest');
const detect = require('../lib/contract-detect');
const tax = require('../lib/contract-tax');
const gateway = require('../lib/contract-gateway');
const contracts = require('../lib/contracts');
const contactsClient = require('../lib/contacts-client');

let n = 0;
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
const tx = (name, cents, daysAgo, account = 'Giro', text = '') => getDb().prepare("INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, 'x')")
  .run(account, ago(daysAgo), cents, name, text, `s${n += 1}`).lastInsertRowid;
const series = (name, cents, every, count, account) => { for (let i = count - 1; i >= 0; i -= 1) tx(name, cents, i * every, account); };
const find = (key, o) => suggest.list(o).items.find((s) => s.key === key);

test('rhythms: monthly, quarterly, yearly; amount is the median; kind from keywords', () => {
  series('Stadtwerke Musterstadt GmbH', -8000, 30, 8);
  series('Muster Versicherung AG', -4500, 91, 4);
  tx('Muster Haftpflicht AG', -9000, 365, 'Zweitkonto'); tx('Muster Haftpflicht AG', -9000, 0, 'Zweitkonto');
  const m = find('stadtwerke musterstadt'); assert.equal(m.interval, 'monthly'); assert.equal(m.kind, 'energy'); assert.equal(m.amount_cents, 8000);
  assert.equal(m.count, 8); assert.equal(m.sources[0].type, 'bank'); assert.equal(m.last_on, ago(0));
  const q = find('muster versicherung'); assert.equal(q.interval, 'quarterly'); assert.equal(q.kind, 'insurance'); assert.equal(q.start_on, ago(273));
  const y = find('muster haftpflicht'); assert.equal(y.interval, 'yearly'); assert.equal(y.amount_cents, 9000);
  assert.ok(q.notes.includes('Beginn frühestens'), 'first booking is the start of the data'); assert.ok(!m.notes.includes('Beginn frühestens'));
  assert.ok(m.confidence > 0.7 && m.confidence <= 1);
});

test('a raised amount: current value is the last, with a hint; varying amounts, one booking, inactive and noise are not suggested', () => {
  series('Muster Telefon AG', -3000, 30, 8); for (const d of [60, 30, 0]) tx('Muster Telefon AG', -3600, d);
  const t = find('muster telefon'); assert.equal(t.amount_cents, 3600); assert.ok(t.notes.some((x) => /Betrag geändert/.test(x)));
  [5000, 900, 17000, 2300].forEach((c, i) => tx('Zufall Markt GmbH', -c, i * 30));
  tx('Einmal Firma GmbH', -5000, 10);
  series('Alter Verein e.V.', -1500, 30, 6); // last booking 5 months back: older than 1.5 rhythms + 20 days
  getDb().prepare("UPDATE transactions SET booked_on = date(booked_on, '-150 days') WHERE counterparty = 'Alter Verein e.V.'").run();
  series('Tankstelle Mustertal', -6000, 30, 6); series('Rewe Markt', -2000, 30, 6);
  const keys = suggest.list().items.map((s) => s.key);
  for (const k of ['zufall markt', 'einmal firma', 'alter verein', 'tankstelle mustertal', 'rewe markt']) assert.ok(!keys.includes(k), k);
});

test('persons are hidden unless asked for; dismissed ones stay away', () => {
  series('Erika Mustermann', -20000, 30, 6);
  assert.equal(find('erika mustermann'), undefined);
  const p = find('erika mustermann', { persons: true }); assert.ok(p.person && p.notes.includes('Person, prüfen'));
  assert.ok(suggest.list().hidden_persons >= 1);
  assert.equal(suggest.dismiss(['erika mustermann'], 'a@beispiel.de'), 1);
  assert.equal(find('erika mustermann', { persons: true }), undefined);
  assert.equal(detect.looksLikePerson('Muster Versicherung', 'other'), false);
});

test('an existing contract (by partner or by assigned bookings) is not suggested again', () => {
  series('Beispiel Strom AG', -7000, 30, 5); series('Zweiter Anbieter GmbH', -1200, 30, 5);
  assert.ok(find('beispiel strom'));
  contracts.create({ title: 'Strom', kind: 'energy', partner_name: 'Beispiel Strom AG', amount_cents: 7000 }, 'a'); // takes its bookings
  assert.equal(find('beispiel strom'), undefined);
  contracts.create({ title: 'Zweiter Anbieter GmbH Mobilfunk' }, 'a');
  assert.equal(find('zweiter anbieter'), undefined, 'the title names the partner');
});

test('a flat: from the property account, or from the street in the text', () => {
  const db = getDb();
  db.prepare("INSERT INTO estate_units (unit_key, address, unit) VALUES ('U1', '10115, Berlin, Musterstraße 3a, WE 27', 'WE 27')").run();
  db.prepare("INSERT INTO accounts (name, scope, updated_at) VALUES ('Musterstr 3a WE 27', 'immobilien', 'x'), ('Treuhand Muster', 'treuhand', 'x')").run();
  series('Hausverwaltung Muster GmbH', -25000, 30, 6, 'Musterstr 3a WE 27');
  assert.equal(find('hausverwaltung muster').unit_key, 'U1');
  assert.equal(find('hausverwaltung muster').kind, 'rent');
  series('Gebuehr Treuhand GmbH', -2000, 30, 6, 'Treuhand Muster');
  assert.equal(find('gebuehr treuhand'), undefined, 'trust accounts are left out');
  series('Gebäudeversicherung Bund AG', -9000, 91, 4); getDb().prepare("UPDATE transactions SET text = 'Beitrag Musterstraße 3a WE 27' WHERE counterparty = 'Gebäudeversicherung Bund AG'").run();
  assert.equal(find('gebaeudeversicherung bund').unit_key, 'U1');
});

test('tax return: LLM and reader mocked; merged into a bank suggestion, else an own yearly one; cached', async () => {
  series('Swiss Muster Leben AG', -10000, 30, 6);
  let calls = 0;
  tax.setReader(async () => 'Seite 1: Versicherungsbeiträge'); 
  tax.setChat(async () => { calls += 1; return '```json\n{"contracts":[{"partner":"Swiss Muster Leben AG","kind":"insurance","yearly_amount":"1.200,00","contract_no":"LV-4711"},{"partner":"Nur Steuer Rente AG","kind":"insurance","yearly_amount":2400}]}\n```'; });
  getDb().prepare("INSERT INTO tax_years (year, return_url) VALUES (2025, 'https://drive.google.com/file/d/abcdefghij1234567/view')").run();
  assert.deepEqual(await tax.readReturn({ year: 2025 }, { email: 'a@beispiel.de' }), { year: 2025, count: 2, cached: false });
  assert.equal((await tax.readReturn({ year: 2025 }, { email: 'a@beispiel.de' })).cached, true); assert.equal(calls, 1);
  const m = find('swiss muster leben'); assert.deepEqual(m.sources.map((s) => s.type), ['bank', 'tax']); assert.equal(m.contract_no, 'LV-4711'); assert.ok(!m.notes.some((x) => /Steuer 2025/.test(x)), '100 a month = 1200 a year: agrees'); assert.equal(m.sources[1].year, 2025);
  const o = find('nur steuer rente'); assert.equal(o.interval, 'yearly'); assert.equal(o.amount_cents, 240000); assert.equal(o.count, 0);
  await assert.rejects(() => tax.readReturn({ year: 2020 }, { email: 'a@beispiel.de' }), /kein Link/);
  await assert.rejects(() => tax.readReturn({ url: 'https://example.org/x', year: 2024 }, { email: 'a@beispiel.de' }), /Datei/);
  assert.deepEqual(tax.parse('kein json'), []);
  tax.setReader(null); tax.setChat(null);
});

test('gateway: pdf bytes then text, as the signed-in user', async () => {
  const seen = [];
  gateway.setRpc(async (email, method, p) => { seen.push([email, p.name]); return { content: [{ text: p.name === 'google_drive_pdfBytes' ? JSON.stringify({ name: 'x.pdf', base64: 'QQ==' }) : 'Text' }] }; });
  tax.setChat(async () => '{"contracts":[]}');
  assert.equal((await tax.readReturn({ url: 'https://drive.google.com/open?id=abcdefghij1234567', year: 2024 }, { email: 'a@beispiel.de' })).count, 0);
  assert.deepEqual(seen.map((x) => x[1]), ['google_drive_pdfBytes', 'google_files_text']);
  gateway.setRpc(null); tax.setChat(null);
});

test('API: rights, route order, dismiss, apply creates the contract and links the bookings', async () => {
  series('Neu Anlegen Versicherung AG', -5500, 30, 6);
  contactsClient.partners = async () => []; // no contact: the contract keeps the name
  const t = await startApp(); const A = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: t.base } };
  try {
    assert.equal((await t.call('/api/contracts/suggestions', { as: 'gast@beispiel.de', role: 'user' })).status, 403);
    const r = await t.call('/api/contracts/suggestions', A); assert.equal(r.status, 200);
    const list = await r.json(); assert.ok(Array.isArray(list.items), 'not taken as contract number');
    const key = list.items.find((s) => s.key === 'neu anlegen versicherung').key;
    const post = (p, body) => t.call(`/api/contracts/suggestions/${p}`, { ...A, method: 'POST', body });
    assert.equal((await post('apply', { keys: ['gibt es nicht'] }).then((x) => x.json())).failed.length, 1);
    const done = await (await post('apply', { keys: [key] })).json();
    assert.equal(done.created.length, 1); assert.equal(done.created[0].assigned, 6); assert.match(done.created[0].number, /^V\d{6}$/);
    const c = contracts.get(done.created[0].number);
    assert.equal(c.title, 'Neu Anlegen Versicherung AG (Versicherung)'); assert.equal(c.interval, 'monthly'); assert.equal(c.amount_cents, 5500); assert.equal(c.start_on, ago(150)); assert.equal(c.end_on, null); assert.match(c.note, /Bank: 6/);
    assert.equal(find(key), undefined, 'now a contract');
    series('Verwerfen Muster GmbH', -1900, 30, 5);
    assert.equal((await (await post('dismiss', { keys: ['verwerfen muster'] })).json()).dismissed, 1);
    assert.equal(find('verwerfen muster'), undefined);
    assert.equal((await post('tax', {})).status, 400);
  } finally { await t.close(); }
});
