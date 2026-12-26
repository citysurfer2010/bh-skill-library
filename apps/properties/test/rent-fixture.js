'use strict';
/** Fake BH Kontakte, BH Versand and BH Vorgänge and invented tenancies for the reminder tests. require() before anything of lib/. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { startApp, tmpDir } = require('./helpers');

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_RENT_RETRY_MS = '0';
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);

const r = require('../lib/records');
const clock = require('../lib/clock');
const ME = 'erika@beispiel.de';
const me = { email: ME, via: 'web' };
const card = (number, name, last_name, salutation, email) => ({ number, name, last_name, salutation, email });
const CONTACTS = {
  C000001: card('C000001', 'Erika Mustermann', 'Mustermann', 'Frau', 'erika.m@beispiel.de'),
  C000002: card('C000002', 'Max Mustermann', 'Mustermann', 'Herr', 'max@beispiel.de'),
  C000003: card('C000003', 'Ohne Post', 'Post', 'Herr', ''),
};
const fx = { sent: [], cases: [], tasks: [], answer: null, dispatchDown: false, contactsDown: false, shipments: {} };

const stub = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const url = req.url.replace('/api/external', ''); const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.startsWith('/contacts/')) return fx.contactsDown ? send(503, { error: 'weg' }) : send(200, CONTACTS[url.slice(10)]);
    if (url === '/rent-notices') {
      if (fx.dispatchDown) return send(503, { error: 'BH Versand weg' });
      // as BH Versand does: it fetches the text of the claimed stage itself
      const got = await fx.t.call(`/api/external/rent-steps/notice?key=${encodeURIComponent(body.key)}`, { headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': ME, 'x-act-as-role': 'admin' } });
      const notice = await got.json();
      if (got.status !== 200) return send(502, notice);
      fx.sent.push({ ...notice, as: req.headers['x-act-as-email'] });
      return send(200, fx.answer || { state: 'sent', shipment: `VS-${String(fx.sent.length).padStart(4, '0')}` });
    }
    if (url.startsWith('/shipments/')) return send(200, { status: fx.shipments[url.slice(11)] || 'Fehler' });
    if (url === '/cases') { fx.cases.push(body); return send(201, { number: `V${String(fx.cases.length).padStart(6, '0')}`, tasks: { open: [] } }); }
    if (/^\/cases\/V\d+\/tasks$/.test(url)) { fx.tasks.push(body); return send(200, {}); }
    return send(404, { error: 'gibt es nicht' });
  });
});

async function setup() {
  await new Promise((ok) => stub.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${stub.address().port}`;
  Object.assign(process.env, { BH_CONTACTS_URL: url, BH_DISPATCH_URL: url, BH_CASES_URL: url });
  fx.t = await startApp();
}
async function teardown() { await fx.t.close(); stub.close(); }

const make = (object, body) => r.create(object, body, me).number;
let building; let bank; let n = 0;
const rent = (amount_cents, valid_from, reason = 'step', kind = 'cold_rent') => ({ kind, amount_cents, valid_from, reason });
/** A tenancy from 2024 with a first rent of 700 €, its own flat, account and tenants. */
function tenancy({ steps = [rent(75000, '2027-01-01')], tenants = ['C000001'], account = true, more = {}, terms } = {}) {
  building ||= make('building', { property: make('property', { name: 'WEG Musterstraße' }), street: 'Musterstraße', house_no: '3a' });
  n += 1;
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' });
  const number = make('agreement', { start_on: '2024-01-01', utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', rent_adjustment: 'stepped', ...more,
    children: { agreement_unit: [{ unit, role: 'main' }], agreement_party: tenants.map((c, i) => ({ role: i ? 'tenant_co' : 'tenant_main', contact_ref: c, contact_label: CONTACTS[c].name })),
      term: terms || [rent(70000, '2024-01-01', 'initial'), rent(15000, '2024-01-01', 'initial', 'service_advance'), rent(5000, '2024-01-01', 'initial', 'heating_advance'), ...steps] } });
  bank ||= make('bank_account', { label: 'Mietkonto', holder: 'Vera Vermieterin', iban: 'DE89370400440532013000', kind: 'current', valid_from: '2024-01-01' });
  if (account) make('account_assignment', { purpose: 'rent', agreement: number, bank_account: bank });
  return number;
}

/** Empties everything the reminder wrote and archives the tenancies made so far. */
function reset() {
  const { getDb } = require('../lib/db');
  for (const t of ['settings', 'rent_notice', 'rent_action', 'rent_attempt', 'rent_confirm']) getDb().exec(`DELETE FROM ${t}`);
  getDb().exec("UPDATE agreement SET archived_at = '2026-01-01' WHERE archived_at IS NULL");
  Object.assign(fx, { sent: [], cases: [], tasks: [], answer: null, dispatchDown: false, contactsDown: false, shipments: {} });
  clock.set('2026-12-05T10:00:00Z');
}
const switchOn = (lead_days = 30) => require('../lib/rent-settings').save({ enabled: true, lead_days }, me);

/** A person said „Stimmt so“ to every coming stage as it reads now. */
async function confirmAll() {
  const { factsOf } = require('../lib/rent-facts');
  const { day } = clock.berlin();
  for (const g of require('../lib/rent-steps').upcoming(day)) {
    const facts = await factsOf(g, day, me);
    if (facts.fingerprint) require('../lib/rent-confirm').store(g, facts.fingerprint, ME);
  }
}

module.exports = { confirmAll, fx, ME, me, SECRET, CONTACTS, setup, teardown, tenancy, rent, make, reset, switchOn, clock };
