'use strict';
/** Contracts (21.12.2026): number V + 6 digits, partner from the contacts app, monthly sum, bookings assigned. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-contracts-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
const contracts = require('../lib/contracts');

let n = 0;
const tx = (counterparty, cents, text = '', on = '2026-12-01') => getDb().prepare("INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, hash, created_at) VALUES ('Giro', ?, ?, ?, ?, ?, 'x')")
  .run(on, cents, counterparty, text, `h${n += 1}`).lastInsertRowid;

test('a contract gets V + 6 digits; amount per month from the interval; checks', () => {
  const c = contracts.create({ title: 'Hausratversicherung', kind: 'insurance', amount_cents: 12000, interval: 'yearly' }, 'a@beispiel.de');
  assert.match(c.number, /^V\d{6}$/); assert.equal(c.monthly_cents, 1000); assert.equal(c.kind_label, 'Versicherung');
  assert.equal(contracts.get(c.number).id, c.id);
  assert.throws(() => contracts.create({ title: '' }), /Bezeichnung/);
  assert.throws(() => contracts.update(c.id, { partner: 'X1' }), /C000000/);
  assert.throws(() => contracts.update(c.id, { interval: 'daily' }), /Unbekannter Wert/);
  assert.throws(() => contracts.update(c.id, { cancel_by: '31.12.2026' }), /JJJJ-MM-TT/);
  assert.equal(contracts.update(c.number, { interval: 'quarterly', amount_cents: 3000 }).monthly_cents, 1000);
});

test('bookings: partner name or contract number plus a fitting amount; set ones stay; moved by hand', () => {
  const a = tx('Muster Versicherung AG', -3000, 'Beitrag Hausrat');
  const b = tx('Muster Versicherung', -9900, 'Kfz');             // amount does not fit
  const d = tx('Andere Firma', -3050, 'Vertrag HR-778899');        // contract number named
  const e = tx('Muster Versicherung AG', 3000, 'Erstattung');      // money in: not a contribution
  const c = contracts.list('all').items[0];
  contracts.update(c.id, { partner: 'C000001', partner_name: 'Muster Versicherung AG', partner_terms: '', contract_no: 'HR-778899' });
  const got = contracts.get(c.id).transactions.map((t) => Number(t.id)).sort();
  assert.deepEqual(got, [Number(a), Number(d)].sort());
  assert.ok(![b, e].some((x) => got.includes(Number(x))));
  assert.ok(contracts.setTransaction(a, null)); assert.equal(contracts.get(c.id).transactions.length, 1);
  assert.equal(contracts.assign(c.id), 1, 'assigning again takes it back');
});

test('lists: active, cancel soon, ended; monthly sum of the active ones', () => {
  const soon = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  contracts.create({ title: 'Strom', kind: 'energy', amount_cents: 8000, interval: 'monthly', cancel_by: soon }, 'a');
  contracts.create({ title: 'Altes Abo', amount_cents: 999, status: 'ended' }, 'a');
  const l = contracts.list('active');
  assert.deepEqual([l.counts.active, l.counts.ending, l.counts.ended, l.counts.all], [2, 1, 1, 3]);
  assert.equal(l.monthly_cents, 1000 + 8000);
});

test('API: finance rights, same origin, partner taken from the contacts app with its spellings', async () => {
  const secretFile = path.join(process.env.DATA_DIR, 'act-as'); fs.writeFileSync(secretFile, 'k'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;
  const people = { C000007: { number: 'C000007', name: 'Stadtwerke Musterstadt GmbH', aliases: 'SWM', type: 'company', roles: ['creditor'], city: 'Musterstadt' } };
  const cs = http.createServer((req, res) => { res.setHeader('content-type', 'application/json');
    if (req.headers['x-act-as-secret'] !== 'k'.repeat(40)) { res.statusCode = 401; return res.end('{}'); }
    const m = /\/api\/external\/contacts\/(C\d{6})/.exec(req.url);
    if (m) return people[m[1]] ? res.end(JSON.stringify(people[m[1]])) : (res.statusCode = 404, res.end('{"error":"Kontakt nicht gefunden"}'));
    return res.end(JSON.stringify({ items: Object.values(people) })); });
  await new Promise((r) => cs.listen(0, '127.0.0.1', r)); process.env.BH_CONTACTS_URL = `http://127.0.0.1:${cs.address().port}`;
  const t = await startApp(); const A = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: '' } };
  try {
    A.headers.origin = t.base;
    tx('SWM Abschlag', -8000, 'Strom Dezember');
    const made = await (await t.call('/api/contracts', { ...A, method: 'POST', body: { title: 'Strom Wohnung', amount_cents: 8000, partner: 'C000007' } })).json();
    assert.equal(made.partner_name, 'Stadtwerke Musterstadt GmbH'); assert.equal(made.transactions.length, 1, 'found by the other spelling');
    assert.equal((await t.call('/api/contracts', { ...A, method: 'POST', body: { title: 'X', partner: 'C000099' } })).status, 404);
    assert.equal((await (await t.call('/api/contract-partners', A)).json()).items[0].number, 'C000007');
    assert.equal((await t.call(`/api/contracts/${made.number}`, { ...A, method: 'PATCH', body: { note: 'x' }, headers: { origin: 'https://boese.beispiel.de' } })).status, 403);
    assert.equal((await t.call('/api/contracts', { as: 'gast@beispiel.de', role: 'user' })).status, 403);
    const list = await (await t.call('/api/contracts?view=all', A)).json(); assert.ok(list.kinds.insurance && list.intervals.yearly);
    // for the DMS: the contract a document names by its number
    await t.call(`/api/contracts/${made.number}`, { ...A, method: 'PATCH', body: { contract_no: 'SW 100-200' } });
    const ext = { headers: { 'x-act-as-secret': 'k'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } };
    assert.equal((await (await t.call('/api/external/contracts/match?no=sw100200', ext)).json()).contract.number, made.number);
    assert.equal((await (await t.call('/api/external/contracts/match?no=xyz', ext)).json()).contract, null);
    assert.ok((await (await t.call('/api/external/contracts', ext)).json()).items.length >= 1);
    // for the DMS: the flats, and the one flat a written place names
    getDb().prepare("INSERT INTO estate_units (unit_key, address, unit) VALUES (?, ?, ?), (?, ?, ?)").run('k27', '10115, Berlin, Musterstraße 3a', 'WE 27', 'k28', '10115, Berlin, Musterstraße 3a', 'WE 28');
    const units = (await (await t.call('/api/external/units', ext)).json()).items;
    assert.deepEqual(units.map((u) => u.label), ['Musterstraße 3a, WE 27', 'Musterstraße 3a, WE 28']);
    assert.equal((await (await t.call(`/api/external/units/match?place=${encodeURIComponent('Musterstraße 3a, Wohnung 27')}`, ext)).json()).unit.unit_key, 'k27');
    assert.equal((await (await t.call(`/api/external/units/match?place=${encodeURIComponent('Musterstraße 3a')}`, ext)).json()).unit, null);
    const flat = async (place) => (await (await t.call(`/api/external/units/match?place=${encodeURIComponent(place)}`, ext)).json()).unit?.unit_key || null;
    for (const p of ['Wohnung Nr. 27', 'Whg.-Nr. 27', 'Einheit Nr. 27', 'WE-Nr.: 27', 'WE 0027']) assert.equal(await flat(`Musterstraße 3a, ${p}`), 'k27', p);
    assert.equal(await flat('Musterstraße 3a, Nutzeinheit 99'), null);
    assert.equal((await t.call('/api/external/units')).status, 401);
  } finally { await t.close(); cs.close(); delete process.env.BH_ACT_AS_FILE; delete process.env.BH_CONTACTS_URL; }
});
