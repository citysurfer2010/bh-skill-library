'use strict';
/** Tenancies, rent account and bank bookings for the suites of the tenant accounts. Invented data only. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'geheim-'.padEnd(48, 'x'));

const records = require('../lib/records');
const db = require('../lib/db');
const { post } = require('../lib/ledger-post');
const { stateOf } = require('../lib/ledger-state');
const run = require('../lib/ledger-run');

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
// switched on long ago: every tenancy of these suites begins afterwards and is kept from its first day
const switchedOn = (day) => db.run("INSERT INTO ledger_state (key, value) VALUES ('enabled_on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", day);
switchedOn('2000-01-01');
const make = (object, body) => records.create(object, body, me).number;
const change = (object, ref, body) => records.update(object, ref, { ...body, version: records.get(object, ref).version }, me);
const iban = (k) => { const b = `37040044${String(k).padStart(10, '0')}`; return `DE${String(98n - (BigInt(`${b}131400`) % 97n)).padStart(2, '0')}${b}`; };

/** A bank stand-in: items per IBAN of the own account. */
const bank = new Map();
const asked = new Map();
const stub = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  const q = new URL(req.url, 'http://x').searchParams;
  asked.set(q.get('iban'), q.get('from'));
  // like BH Finanzen: only the period asked for
  res.end(JSON.stringify({ items: (bank.get(q.get('iban')) || []).filter((i) => i.booked_on >= q.get('from') && i.booked_on <= q.get('to')) }));
});
const startBank = () => new Promise((r) => stub.listen(0, '127.0.0.1', () => { process.env.BH_FINANCE_URL = `http://127.0.0.1:${stub.address().port}`; r(); }));
const stopBank = () => { stub.close(); db.closeDb(); };

let n = 0; let booking = 0;
/** An account of its own, or a shared one for rooms of one flat. */
function account() {
  n += 1;
  const own = iban(n);
  return { iban: own, number: make('bank_account', { holder: 'Erika Mustermann', label: `Mietkonto ${n}`, iban: own, valid_from: '2015-01-01' }) };
}
function tenancy({ name = 'Max Beispiel', start = '2025-01-01', end = '2025-03-31', cold = 70000, service = 15000, heating = 10000, terms, shared, ...more } = {}) {
  n += 1;
  const property = make('property', { name: `WEG Musterstraße ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' });
  const own = shared || account();
  const positions = terms || [['cold_rent', cold], ['service_advance', service], ['heating_advance', heating]].filter(([, v]) => v).map(([kind, amount_cents]) => ({ kind, amount_cents, valid_from: start }));
  const number = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, ...(end ? { end_on: end } : {}), ...more,
    children: { agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: `C${String(n).padStart(6, '0')}`, contact_label: name }], term: positions } });
  make('account_assignment', { bank_account: own.number, unit, purpose: 'rent' });
  return { number, unit, account: own, row: () => db.one('SELECT * FROM agreement WHERE number = ?', number) };
}

/** One booking of the bank on the own account. */
function pay(t, booked_on, amount_cents, { counterparty = 'Max Beispiel', from = iban(900), text = 'Miete' } = {}) {
  booking += 1;
  bank.set(t.account.iban, [...(bank.get(t.account.iban) || []), { id: booking, booked_on, amount_cents, counterparty, iban: from, text }]);
  return booking;
}
const sollstellung = (t, now) => db.tx(() => post(t.row(), me, now));
const state = (t, now) => stateOf(t.row(), now);
const fetch = () => run.fetchPayments({}, me);
const paymentOf = (financeId) => `ZB-${String(db.one('SELECT id FROM ledger_payment WHERE finance_id = ?', String(financeId)).id).padStart(4, '0')}`;
/** Open cents per month → { '2025-01': 0, … } */
const openBy = (s) => Object.fromEntries([...new Set(s.claims.map((c) => c.month))].sort().map((m) => [m, s.claims.filter((c) => c.month === m).reduce((sum, c) => sum + c.open, 0)]));

module.exports = { switchedOn, me, make, change, records, db, iban, account, tenancy, pay, bank, asked, startBank, stopBank, sollstellung, state, fetch, paymentOf, openBy };
