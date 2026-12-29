'use strict';
/** Setup of the notice tests: the app with the stand-ins, a tenancy at a matched flat, a letter in the DMS. */
const { before, after } = require('node:test');
const { startApp, tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const { fake, add, start } = require('./notice-fakes');

let t; let stop;
before(async () => { stop = await start(); t = await startApp(); });
after(async () => { await t.close(); stop(); });

const admin = { as: 'erika@beispiel.de', role: 'admin' };
const api = async (url, method = 'GET', body) => { const res = await t.call(url, { ...admin, method, body }); return { status: res.status, data: await res.json() }; };
const make = async (object, body) => (await api(`/api/records/${object}`, 'POST', body)).data.number;

/** A tenancy at a flat of its own, matched with finance under `key`. */
async function tenancy(key, extra = {}) {
  const property = await make('property', { name: `WEG ${key}` });
  const building = await make('building', { property, street: 'Musterstraße', house_no: '3a' });
  const unit = await make('unit', { building, unit_no: `WE ${key}`, kind: 'flat', finance_unit_key: key });
  return make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2020-01-01', ...extra,
    children: { agreement_unit: [{ unit, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }] } });
}
const paper = (number, key, more = {}) => ({ number, title: 'Kündigung', sender_name: 'Erika Mustermann', doc_type: 'termination', doc_date: '2026-12-02', received_at: '2026-12-04T09:00:00Z', channel: 'mail', link: `unit:${key}`, ...more });
const versionOf = async (ref) => (await api(`/api/records/agreement/${ref}`)).data.version;
const input = async (ref, more = {}) => ({ version: await versionOf(ref), terminated_by: 'tenant', received_on: '2027-01-04', end_on: '2027-03-31', ...more });
const call = (url, options) => t.call(url, options);

module.exports = { fake, add, api, call, tenancy, paper, versionOf, input };
