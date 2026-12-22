'use strict';
// Nebenkostenabrechnung with invented data: structure, result, deadline, document list and status rules (lib/ only, no server).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cases-'));
const cases = require('../lib/cases');
const { update } = require('../lib/case-update');
const checks = require('../lib/checks');
const { closeDb } = require('../lib/db');

after(() => { closeDb(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const me = { email: 'erika@beispiel.de', role: 'admin' };
const year = cases.create({ type: 'utility_statement_year', topic: '2025', assignee_kind: 'me' }, me);
const tenancy = (title) => cases.create({ parent: year.number, title }, me);
const set = (c, patch) => update(c.number, { ...patch, version: c.version }, me);

test('one main case per year, one sub case per tenancy, two tenants of one flat', () => {
  assert.equal(year.title, 'Nebenkostenabrechnungen 2025');
  const a = tenancy('Musterstraße 3a, Mieter A');
  const b = tenancy('Musterstraße 3a, Mieter B');
  for (const c of [a, b]) {
    assert.equal(c.type, 'utility_statement');
    assert.equal(c.topic, '2025');
    assert.equal(c.status, 'docs_missing');
    assert.equal(c.phase, 'waiting');
  }
  assert.deepEqual(cases.create({ parent: year.number, title: 'C' }, me).documents.map((d) => d.item),
    ['Hausgeldabrechnung', 'Heizkostenabrechnung', 'Grundsteuerbescheid', 'Mietvertrag', 'Vorauszahlungen geprüft']);
});

test('deadline is 31.12. of the following year, reminder 60 days before; a date set by hand stays', () => {
  let c = tenancy('Frist');
  assert.equal(c.due_on, '2026-12-31');
  assert.equal(c.remind_on, '2026-11-01');
  c = set(c, { topic: '2024' });
  assert.equal(c.due_on, '2025-12-31');
  c = set(c, { due_on: '2026-02-15' });
  assert.equal(set(c, { topic: '2025' }).due_on, '2026-02-15');
});

test('proof of receipt in time ends the overdue mark', () => {
  const c = set(tenancy('Zugang'), { topic: '2000' });
  assert.equal(c.due_class, 'overdue');
  assert.equal(set(c, { fields: { received_on: '2001-12-30' } }).due_class, '');
});

test('result in cents: costs minus CO2 share of the landlord minus prepayments', () => {
  let c = tenancy('Ergebnis');
  c = set(c, { fields: { heating_cost: 80_000, operating_cost: 40_050, property_tax: 9_000, co2_landlord: 1_500, other_cost: 500 } });
  assert.deepEqual(c.results, [], 'no result without prepayments');
  c = set(c, { fields: { prepayments: 120_000 } });
  assert.deepEqual(c.results, [{ key: 'result', label: 'Ergebnis', cents: 8_050, text: 'Forderung' }]);
  c = set(c, { fields: { prepayments: 130_000 } });
  assert.equal(c.results[0].cents, -1_950);
  assert.equal(c.results[0].text, 'Guthaben');
  assert.throws(() => set(c, { fields: { heating_cost: 12.5 } }), /ganzen Cent/);
  assert.throws(() => set(c, { fields: { result: 1 } }), /berechnet/);
  assert.throws(() => set(c, { fields: { tenant: 'Erika Mustermann' } }), /Kontaktnummer/);
  c = set(c, { fields: { tenant: { ref: 'C000001', label: 'Erika Mustermann' } } });
  assert.deepEqual(c.fields.tenant, { ref: 'C000001', label: 'Erika Mustermann' });
  assert.equal(c.events.at(-1).new_value, 'Erika Mustermann (C000001)');
  const events = c.events.length;
  assert.equal(set(c, { fields: { tenant: { ref: 'C000001', label: 'Erika Mustermann' }, note: 'x' } }).events.length, events + 1, 'an unchanged contact is no change');
});

test('all documents there: only a suggestion, the status does not change by itself', () => {
  let c = tenancy('Unterlagen');
  for (const [i, d] of c.documents.entries()) {
    assert.equal(c.suggestion, null);
    c = checks.set(c.number, i ? { item: d.item, done: true } : { item: d.item, kind: 'document', ref: 'D000001', label: 'Hausgeld' }, me);
  }
  assert.equal(c.status, 'docs_missing');
  assert.deepEqual(c.suggestion, { status: 'docs_complete', label: 'Unterlagen vollständig' });
  assert.equal(c.documents[0].url, '/dms/d/D000001');
  c = set(c, { status: c.suggestion.status });
  assert.equal(c.suggestion, null);
  assert.throws(() => checks.set(c.number, { item: 'Unbekannt', done: true }, me), /gibt es bei dem Vorgang nicht/);
});

test('"sent" only after approval and with method and date', () => {
  let c = tenancy('Versand');
  const sending = { send_method: 'Post', sent_on: '2026-03-01' };
  assert.throws(() => set(c, { status: 'sent', fields: sending }), /nur nach „Freigegeben“/);
  assert.throws(() => set(c, { status: 'payment_open' }), /nur nach „Versendet“/);
  c = set(set(c, { status: 'approval' }), { status: 'approved' });
  assert.throws(() => set(c, { status: 'sent' }), /fehlt: Versandart, Versendet am/);
  assert.throws(() => set(c, { status: 'sent', fields: { ...sending, send_method: 'Fax' } }), /Post oder E-Mail/);
  c = set(c, { status: 'sent', fields: sending });
  assert.throws(() => set(c, { fields: { sent_on: '' } }), /fehlt: Versendet am/);
  c = set(c, { status: 'payment_open' });
  assert.equal(set(c, { status: 'done' }).phase, 'done');
  assert.throws(() => cases.create({ parent: year.number, title: 'X', status: 'sent' }, me), /nicht beginnen/);
});
