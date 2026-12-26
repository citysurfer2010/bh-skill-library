'use strict';
/** The routes of the tenant accounts: admins only, lists and account over HTTP, the daily run. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const { startApp } = require('./helpers');
const run = require('../lib/ledger-run');

const admin = { as: 'erika@beispiel.de', role: 'admin' };
let app; let t;
before(async () => { await x.startBank(); app = await startApp(); t = x.tenancy({ name: 'Max Beispiel' }); });
after(async () => { await app.close(); x.stopBank(); });
const json = async (url, more = {}) => { const res = await app.call(url, { ...admin, ...more }); return { status: res.status, body: await res.json() }; };
const send = (url, body, more = {}) => json(url, { method: 'POST', body, ...more });

test('ohne Admin 403, ohne Anmeldung 401', async () => {
  for (const [url, method] of [['/api/ledger', 'GET'], [`/api/ledger/${t.number}`, 'GET'], ['/api/ledger-payments', 'GET'], ['/api/ledger/run', 'POST'], [`/api/ledger/${t.number}/bookings`, 'POST']]) {
    assert.equal((await app.call(url, { as: 'u@beispiel.de', role: 'user', method, body: method === 'POST' ? {} : undefined })).status, 403, url);
    assert.equal((await app.call(url, { method, body: method === 'POST' ? {} : undefined })).status, 401, url);
  }
});

test('Lauf, Liste, Konto, Zahlung, Buchung über die Routen', async () => {
  x.pay(t, '2025-01-03', 95000);
  assert.equal((await send('/api/ledger/run', { dry_run: true })).body.created, 9);
  assert.equal((await send('/api/ledger/run', {})).body.open_cents, 190000);
  assert.equal((await send('/api/ledger/fetch', {})).body.imported, 0);
  const list = (await json('/api/ledger?view=arrears')).body;
  assert.deepEqual([list.items[0].agreement, list.items[0].overdue_cents, list.items[0].oldest_open_month], [t.number, 190000, '2025-02']);
  const made = await send(`/api/ledger/${t.number}/bookings`, { type: 'damage', amount_cents: 1000, due_on: '2025-03-20' });
  assert.equal(made.status, 201);
  assert.equal((await send(`/api/ledger-bookings/${made.body.number}/cancel`, { reason: 'x' })).status, 200);
  const account = (await json(`/api/ledger/${t.number}`)).body;
  assert.equal(account.summary.balance_cents, 190000);
  assert.equal(account.entries.at(-1).balance_cents, 190000);
  assert.equal((await json(`/api/ledger/${t.number}/payers`)).body.items.length, 0);
  assert.equal((await json('/api/ledger-payments?view=all')).body.items.length, 1);
  assert.equal((await send(`/api/ledger/${t.number}/settings`, { version: 7 })).status, 409);
  assert.match((await send('/api/ledger/run', { force: true })).body.error, /Unbekannte Angabe/);
  assert.equal((await json('/api/ledger/RA-9999')).status, 404);
  assert.equal((await json('/api/ledger?view=nix')).status, 400);
});

test('der tägliche Lauf bucht und fragt die Bank höchstens alle vier Stunden', async () => {
  await app.call('/api/me', admin);
  const later = Date.now() + 5 * 3600_000;
  assert.equal((await run.tick(later)).fetched, true);
  assert.equal((await run.tick(Date.now())).fetched, false);
});
