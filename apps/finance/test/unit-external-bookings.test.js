'use strict';
/** GET /api/external/bookings: the bookings of one own account for another app, read only. Invented data only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-bookings-'));
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'x'.repeat(40));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');

const OWN = 'DE89370400440532013000';
const OTHER = 'DE02120300000000202051';
const db = getDb();
db.prepare("INSERT INTO bank_sessions (session_id, aspsp, created_by, created_at) VALUES ('s', 'Testbank', 'x', 'x')").run();
db.prepare("INSERT INTO bank_accounts (uid, session_id, aspsp, iban, label, created_at) VALUES ('u', 's', 'Testbank', ?, 'Hauskonto', 'x')").run(OWN);
let n = 0;
const add = (account, day, cents, iban) => db.prepare('INSERT INTO transactions (account, booked_on, amount_cents, counterparty, text, counterparty_iban, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  .run(account, day, cents, 'WEG Beispiel', 'Hausgeld', iban, `h${n += 1}`, 'x');
add('Hauskonto', '2026-03-01', -30000, OTHER);
add('Hauskonto', '2026-03-03', 30000, null);
add('Hauskonto', '2025-12-31', -1, OTHER);
add('Anderes Konto', '2026-03-02', -999, OTHER);

test('bookings of the account with that IBAN in the period, for the platform app and a person with finance access', async () => {
  const t = await startApp();
  const headers = { 'x-act-as-secret': 'x'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' };
  const get = (query, more = {}) => t.call(`/api/external/bookings?${query}`, { headers: { ...headers, ...more } });
  try {
    const out = await (await get(`iban=${OWN}&from=2026-01-01&to=2026-12-31`)).json();
    assert.deepEqual(out.items.map(({ id, ...x }) => x), [
      { booked_on: '2026-03-01', amount_cents: -30000, counterparty: 'WEG Beispiel', iban: OTHER, text: 'Hausgeld' },
      { booked_on: '2026-03-03', amount_cents: 30000, counterparty: 'WEG Beispiel', iban: '', text: 'Hausgeld' }]);
    assert.ok(out.items.every((x) => Number.isInteger(x.id)));
    // an account without bookings here is said, never an empty list that reads like "nothing paid"
    assert.equal((await get(`iban=${OTHER}&from=2026-01-01&to=2026-12-31`)).status, 404);
    for (const bad of ['from=2026-01-01&to=2026-12-31', `iban=${OWN}&from=1.1.2026&to=2026-12-31`, `iban=${OWN}`]) assert.equal((await get(bad)).status, 400, bad);
    assert.equal((await get(`iban=${OWN}&from=2026-01-01&to=2026-12-31`, { 'x-act-as-secret': 'y'.repeat(40) })).status, 401);
    assert.equal((await get(`iban=${OWN}&from=2026-01-01&to=2026-12-31`, { 'x-act-as-role': 'user', 'x-act-as-email': 'gast@beispiel.de' })).status, 403);
    assert.equal((await t.call(`/api/external/bookings?iban=${OWN}&from=2026-01-01&to=2026-12-31`)).status, 401);
    // read only: there is nothing to write to
    assert.notEqual((await t.call('/api/external/bookings', { method: 'POST', headers, body: {} })).status, 200);
  } finally { await t.close(); }
});
