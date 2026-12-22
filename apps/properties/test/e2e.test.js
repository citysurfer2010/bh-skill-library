'use strict';
/** E2E over HTTP against the test instance: an admin's way from a new building to a released statement. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const PORT = parseInt(process.env.PORT || '3500', 10);
const BASE = `http://127.0.0.1:${PORT}`;
const admin = { 'x-user-email': 'erika@beispiel.de', 'x-user-name': 'Erika Mustermann', 'x-user-role': 'admin' };
const get = (url, headers = admin) => fetch(BASE + url, { headers, redirect: 'manual' });
const send = async (method, url, body) => {
  const res = await fetch(BASE + url, { method, headers: { ...admin, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const make = async (object, body) => { const r = await send('POST', `/api/records/${object}`, body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.number; };

before(async () => {
  if ((await get('/health')).status !== 200) throw new Error(`properties läuft nicht auf ${BASE}`);
});

test('Seite kommt, jedes verlinkte Asset lädt, tiefe Pfade liefern dieselbe Seite', async () => {
  const html = await (await get('/')).text();
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 7);
  for (const u of urls) assert.equal((await get(u.split('?')[0].slice('/properties'.length))).status, 200, u);
  for (const p of ['/buildings', '/agreements?view=ended&q=x', '/deposits', '/statements?year=2025', '/contracts', '/accounts', '/units/U-0001', '/properties/P-0001', '/agreements/RA-0001', '/deposits/KT-0001', '/contracts/SC-0001', '/accounts/BA-0001', '/statements/NK-0001', '/statements/RA-0001/2025']) assert.match(await (await get(p)).text(), /home-page\.js/, p);
});

test('Strecke: Liegenschaft, Gebäude, Einheit, Mietverhältnis, Kosten, Vorschau, Freigabe', async () => {
  const property = await make('property', { name: 'WEG Musterstraße' });
  const building = await make('building', { property, street: 'Musterstraße', house_no: '3a' });
  const unit = await make('unit', { building, unit_no: 'WE 1', kind: 'flat' });
  const agreement = await make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2025-01-01', children: { agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Max Beispiel' }],
    term: [{ kind: 'service_advance', amount_cents: 10000, valid_from: '2025-01-01' }] } });
  await make('cost_statement', { unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 150000 }] } });
  const preview = (await send('GET', `/api/agreements/${agreement}/preview?year=2025`)).data;
  assert.equal(preview.result_cents, 30000);
  const draft = (await send('POST', `/api/agreements/${agreement}/statements`, { year: 2025 })).data;
  const done = await send('POST', `/api/statements/${draft.statement.number}/release`, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' });
  assert.equal(done.data.released, true);
  const again = await send('POST', `/api/agreements/${agreement}/statements`, { year: 2025, paid_override_cents: 1 });
  assert.equal(again.status, 409);
  const list = (await send('GET', '/api/overview?q=musterstra')).data; // the suite runs twice against the same server
  assert.equal(list.items[0].tenants, 'Max Beispiel');
  assert.equal(list.shown, `${list.items.length} von ${list.items.length}`);
  assert.ok(list.items.some((i) => i.unit === unit || i.number === unit), JSON.stringify(list.items[0]));
});

test('unbekannte Adresse: 404-Seite, unter /api/ JSON', async () => {
  const page = await get('/gibt-es-nicht');
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal((await (await get('/api/gibt-es-nicht')).json()).code, 404);
});
