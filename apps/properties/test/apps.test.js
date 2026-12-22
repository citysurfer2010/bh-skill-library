'use strict';
/** The other apps, stubbed: finance take-over only by fixed key and never twice; cases, documents and contact search. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'geheim-'.padEnd(48, 'x'));

const asked = [];
const answers = {
  '/units': { items: [{ unit_key: 'k-1', label: 'Musterstraße 3a, WE 1' }] },
  '/contracts': { items: [{ number: 'V000001', title: 'Strom', partner: 'C000007', partner_name: 'Beispielwerke', contract_no: 'X1', status: 'active' }] },
  '/contacts': { items: [{ number: 'C000001', name: 'Max Beispiel' }] },
  '/documents': { items: [{ number: 'D000001', title: 'Bescheid' }] },
  '/cases': { items: [{ number: 'V000001', title: 'Heizung', status_label: 'Offen', due_on: null }] },
};
const stub = http.createServer((req, res) => {
  asked.push(req.url);
  const hit = answers[new URL(req.url, 'http://x').pathname.replace('/api/external', '')];
  res.writeHead(hit ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(hit || { error: 'nicht da' }));
});

let t;
before(async () => {
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${stub.address().port}`;
  Object.assign(process.env, { BH_FINANCE_URL: url, BH_CONTACTS_URL: url, BH_DMS_URL: url, BH_CASES_URL: url });
  t = await startApp();
});
after(async () => { await t.close(); stub.close(); });

const admin = { as: 'a@beispiel.de', role: 'admin' };
const api = async (url, method = 'GET', body) => { const res = await t.call(url, { ...admin, method, body }); return { status: res.status, data: await res.json() }; };

test('Abgleich: Vorschlag, Übernahme nach Bestätigung, zweiter Lauf legt nichts an', async () => {
  const property = (await api('/api/records/property', 'POST', { name: 'WEG' })).data.number;
  const building = (await api('/api/records/building', 'POST', { property, street: 'Musterstraße' })).data.number;
  const first = (await api('/api/suggestions')).data;
  assert.deepEqual([first.units.length, first.contracts.length, first.units_shown], [1, 1, '1 von 1']);
  assert.equal((await api('/api/records/unit')).data.total, 0, 'ohne Bestätigung nichts');
  const body = { kind: 'unit', ref: 'k-1', building, unit_no: 'WE 1' };
  assert.equal((await api('/api/suggestions/take-over', 'POST', body)).status, 201);
  const again = await api('/api/suggestions/take-over', 'POST', body);
  assert.deepEqual([again.status, again.data.duplicate], [200, true]);
  const contract = await api('/api/suggestions/take-over', 'POST', { kind: 'contract', ref: 'V000001', unit: 'U-0001', type: 'power' });
  assert.equal(contract.data.provider_ref, 'C000007');
  assert.deepEqual((await api('/api/suggestions')).data.units, []);
  assert.equal((await api('/api/suggestions/take-over', 'POST', { kind: 'unit', ref: 'gibt-es-nicht', building, unit_no: '2' })).status, 404);
  assert.equal((await api('/api/suggestions/take-over', 'POST', { kind: 'x' })).status, 400);
});

test('Vorgänge und Dokumente nur bei abgeglichener Kennung; Suche geht mit Suchwort an die andere App', async () => {
  const related = (await api('/api/units/U-0001/related')).data;
  assert.deepEqual([related.matched, related.cases[0].number, related.documents[0].url], [true, 'V000001', '/dms/p/unit%3Ak-1']);
  assert.ok(asked.includes('/api/external/cases?unit=k-1&phase=open,in_progress,waiting'));
  const other = (await api('/api/records/unit', 'POST', { building: 'B-0001', unit_no: 'WE 2', kind: 'flat', usage: 'vacant' })).data.number;
  assert.equal((await api(`/api/units/${other}/related`)).data.matched, false);
  for (const kind of ['contact', 'document', 'case']) assert.equal((await api(`/api/link-targets?kind=${kind}&q=muster`)).data.items.length, 1, kind);
  assert.ok(asked.some((u) => u.startsWith('/api/external/contacts?q=muster')));
  assert.equal((await api('/api/link-targets?kind=x')).status, 400);
  answers['/cases'] = null;
  assert.equal((await api('/api/units/U-0001/related')).data.errors.length, 1);
});

test('Werkzeuge bekommen kurze Antworten', async () => {
  const headers = { 'x-act-as-secret': 'geheim-'.padEnd(48, 'x'), 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' };
  const get = async (url) => (await t.call(`/api/external${url}`, { headers })).json();
  assert.ok(JSON.stringify(await get('/schema')).length < 1500);
  assert.equal((await get('/units/U-0001/dossier?events=1')).events.length, 1);
  assert.equal((await get('/overview?limit=1')).items.length, 1);
});
