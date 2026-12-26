'use strict';
/** Fake BH Kontakte, BH Versand and BH Vorgänge and invented tenancies for the rent adjustments. require() before anything of lib/. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { startApp, tmpDir } = require('./helpers');

/** The day of the tests; setDay moves it, the hour stays 10:00 UTC. */
const RealDate = Date;
let offset = 0;
global.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
  static now() { return RealDate.now() + offset; }
};
const TODAY = '2026-12-26';
const setDay = (day = TODAY) => { offset = RealDate.parse(`${day}T10:00:00Z`) - RealDate.now(); };
setDay();

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);

const records = require('../lib/records');
const db = require('../lib/db');
const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
const places = require('./adjust-places');
for (const body of places.BODIES) require('../lib/adjust-values').save(body, me);
db.run("INSERT INTO ledger_state (key, value) VALUES ('enabled_on', '2000-01-01')");
const make = (object, body) => records.create(object, body, me).number;
const card = (name, last_name, salutation, email) => ({ name, last_name, salutation, email, street: 'Musterstraße 3a', zip: '10115', city: 'Musterstadt' });
const CONTACTS = { C000001: card('Erika Mustermann', 'Mustermann', 'Frau', 'erika.m@beispiel.de'), C000002: card('Vera Vermieterin', 'Vermieterin', 'Frau', 'vera@beispiel.de') };
const fx = { shipments: [], cases: [], discarded: [], status: 'Entwurf', refuse: false };

const stub = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = req.url.replace('/api/external', ''); const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const send = (data) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.startsWith('/contacts/')) return send(CONTACTS[url.slice(10)]);
    if (url === '/shipments') { fx.shipments.push(body); return send({ number: `VS-${String(fx.shipments.length).padStart(4, '0')}` }); }
    if (/^\/shipments\/[^/]+\/discard$/.test(url)) {
      if (fx.refuse) { res.writeHead(409, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'Schon (vielleicht) versendet, nicht mehr verwerfbar' })); }
      fx.discarded.push(url.split('/')[2]); return send({ status: 'Verworfen' });
    }
    if (url.startsWith('/shipments/')) return send({ status: fx.status, deliveries: fx.deliveries || [{ sent_at: '2026-01-05T10:00:00Z' }] });
    if (url === '/cases') { fx.cases.push(body); return send({ number: `V${String(fx.cases.length).padStart(6, '0')}`, tasks: { open: [] } }); }
    return send({});
  });
});

async function setup() {
  await new Promise((ok) => stub.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${stub.address().port}`;
  Object.assign(process.env, { BH_CONTACTS_URL: url, BH_DISPATCH_URL: url, BH_CASES_URL: url });
  fx.t = await startApp();
}
async function teardown() { await fx.t.close(); stub.close(); }

let n = 0; let bank;
/** A flat of 100 m² with a rent of 700 € since 2020. */
function tenancy({ city = 'Musterstadt', start = '2020-01-01', terms, table = 1000, area = 100, ...more } = {}) {
  n += 1;
  const property = make('property', { name: `WEG Musterstraße ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: '3a', zip: '10115', city });
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind: 'flat', area_sqm: area });
  make('property_role', { property, role: 'owner', contact_ref: 'C000002', contact_label: 'Vera Vermieterin', share_pct: 100 });
  const rent = (kind, amount_cents) => ({ kind, amount_cents, valid_from: start, reason: 'initial' });
  const number = make('agreement', { start_on: start, utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', ...more,
    children: { agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }],
      term: terms || [rent('cold_rent', 70000), rent('service_advance', 15000), rent('heating_advance', 5000)] } });
  bank ||= make('bank_account', { label: 'Mietkonto', holder: 'Vera Vermieterin', iban: 'DE89370400440532013000', valid_from: '2015-01-01' });
  make('account_assignment', { purpose: 'rent', agreement: number, bank_account: bank });
  const edition = require('../lib/adjust-rules').ruleFor('rent_table', city, TODAY, places.RULES)?.value || 'Mietspiegel';
  if (table) require('../lib/adjust-values').save({ kind: 'rent_table', unit, per_sqm_cents: table, field: 'Feld A1', edition, source: 'Mietspiegel, Seite 3', as_of: '2026-01-01' }, me);
  return { number, unit, row: () => db.one('SELECT * FROM agreement WHERE number = ?', number), terms: () => db.all("SELECT t.* FROM term t JOIN agreement a ON a.id = t.agreement WHERE a.number = ? AND t.kind = 'cold_rent' AND t.archived_at IS NULL ORDER BY valid_from", number) };
}

/**
 * A released utility statement, made the way the app makes one: entries of the owners' statement, draft, release.
 * costs: [[kind, cents, co2 of the landlord]], kind 'cost' or 'heating'. → its number
 */
function statement(t, from, to, costs, draftInput = {}) {
  const utility = require('../lib/utility');
  const paper = make('cost_statement', { unit: t.unit, period_from: from, period_to: to, source: 'weg', status: 'complete' });
  costs.forEach(([kind, amount_cents, co2]) => make('cost_item', { cost_statement: paper, amount_cents, ...(kind === 'heating'
    ? { cost_type: 'combined_heating', title: 'Heizung und Warmwasser', ...(co2 ? { co2_landlord_cents: co2 } : {}) } : { cost_type: 'caretaker', title: 'Hauswart' }) }));
  const draft = utility.saveDraft(t.number, { period_from: from, period_to: to, ...draftInput }, me);
  utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall' }, me);
  return draft.statement.number;
}

module.exports = { setDay, statement, fx, me, make, records, db, SECRET, setup, teardown, tenancy };
