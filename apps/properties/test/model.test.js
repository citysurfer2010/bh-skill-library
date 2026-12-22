'use strict';
/** Every relation and every guard of the model, against a real database. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const utility = require('../lib/utility');
const { unitDossier, placeDossier } = require('../lib/dossier');
const { overview } = require('../lib/overview');
const { OBJECTS } = require('../lib/model');
const { schema } = require('../lib/schema-info');
const { ibanValid, ibanGroups, ibanShort } = require('../lib/format');
const { nextCancel, agreementStatus, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const IBAN = 'DE89370400440532013000'; // documented example number
const make = (object, body) => r.create(object, body, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
let p; let b; let u; let u2; let a;

before(() => {
  p = make('property', { name: 'WEG Musterstraße', mea_total: 1000 }).number;
  b = make('building', { property: p, street: 'Musterstraße', house_no: '3a' }).number;
  u = make('unit', { building: b, unit_no: 'WE 1', kind: 'flat' }).number;
  u2 = make('unit', { building: b, unit_no: 'SP 1', kind: 'parking' }).number;
  a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: u, role: 'main' }, { unit: u2, role: 'parking' }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Max Beispiel' }, { role: 'tenant_co', contact_ref: 'C000002' }],
    term: [{ kind: 'cold_rent', amount_cents: 80000, valid_from: '2024-01-01' }] } }).number;
});

test('jede Beziehung ist ein Fremdschlüssel in der Datenbank', () => {
  assert.equal(db.one('PRAGMA foreign_keys').foreign_keys, 1);
  for (const o of Object.values(OBJECTS)) {
    const keys = db.all(`PRAGMA foreign_key_list("${o.key}")`).map((k) => `${k.from}>${k.table}`).sort();
    const want = Object.entries(o.fields).filter(([, d]) => d.type === 'ref' || d.type === 'master').map(([n, d]) => `${n}>${d.ref || d.master}`).sort();
    assert.deepEqual(keys, want, o.key);
  }
  refuses(() => db.run("INSERT INTO building (property, street, created_by, created_at, updated_by, updated_at) VALUES (999, 'x', 'a', 'a', 'a', 'a')"), /FOREIGN KEY/);
});

test('unbekannte Verweise, Werte und Felder werden abgelehnt', () => {
  refuses(() => make('building', { property: 'P-9999', street: 'x' }), /nicht gefunden/);
  refuses(() => make('unit', { building: b, unit_no: 'X', kind: 'castle' }), /unbekannter Wert/);
  refuses(() => make('agreement_party', { agreement: a, role: 'owner', contact_ref: 'C000003' }), /unbekannter Wert/);
  refuses(() => make('property', { name: 'x', colour: 'red' }), /Unbekanntes Feld/);
  refuses(() => make('unit', { building: b, unit_no: 'WE 1', kind: 'flat' }), /gibt es schon/);
  refuses(() => r.list('nothing'), /Unbekanntes Objekt/);
});

const v = (object, number) => ({ version: r.get(object, number).version });

test('genau eine Zuordnung bei Rolle, Vertrag, Konto', () => {
  refuses(() => make('property_role', { role: 'manager', contact_ref: 'C000009' }), /genau eine Zuordnung/);
  refuses(() => make('contract', { unit: u, building: b, type: 'power', title: 'Strom' }), /genau eine Zuordnung/);
  assert.ok(make('property_role', { unit: u, role: 'owner', contact_ref: 'C000009', share_pct: 50 }).number);
  assert.ok(make('property_role', { unit: u, role: 'owner', contact_ref: 'C000008', share_pct: 50 }).number);
  refuses(() => make('property_role', { unit: u, role: 'owner', contact_ref: 'C000009' }), /überschneidet/);
});

test('keine zwei Mietverhältnisse gleichzeitig je Einheit; Entwurf und Anschluss sind erlaubt', () => {
  const second = (extra) => make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2025-01-01', ...extra, children: { agreement_unit: [{ unit: u, role: 'main' }] } });
  refuses(() => second({}), /schon ein Mietverhältnis/);
  assert.equal(r.list('agreement').total, 1, 'nichts halb angelegt');
  const draft = second({ draft: true });
  refuses(() => r.update('agreement', draft.number, { draft: false, version: draft.version }, me), /schon ein Mietverhältnis/);
  const first = r.get('agreement', a);
  r.update('agreement', a, { end_on: '2099-06-30', terminated_on: '2099-03-01', version: first.version }, me);
  const next = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2099-07-01', children: { agreement_unit: [{ unit: u, role: 'main' }] } });
  refuses(() => r.update('agreement', a, { end_on: null, version: r.get('agreement', a).version }, me), /schon ein Mietverhältnis/);
  r.archive('agreement', next.number, { version: next.version }, me);
});

test('keine überlappenden Zeiträume je Art; der neue Stand beendet den offenen', () => {
  make('term', { agreement: a, kind: 'cold_rent', amount_cents: 85000, valid_from: '2025-07-01' });
  const terms = r.list('term', { agreement: a, kind: 'cold_rent' }).items;
  assert.equal(terms[0].valid_to, '2025-06-30');
  refuses(() => make('term', { agreement: a, kind: 'cold_rent', amount_cents: 1, valid_from: '2024-06-01', valid_to: '2024-07-01' }), /überschneidet/);
  refuses(() => make('term', { agreement: a, kind: 'parking', amount_cents: 1, valid_from: '2025-01-02', valid_to: '2025-01-01' }), /passen nicht zusammen/);
  for (const [object, body] of [['charge', { kind: 'house_money', amount_cents: 20000, status: 'resolved', resolved_on: '2023-12-01', document_ref: 'D000001' }], ['tax_notice', { annual_cents: 30000 }]]) {
    make(object, { unit: u, valid_from: '2024-01-01', valid_to: '2024-12-31', ...body });
    refuses(() => make(object, { unit: u, valid_from: '2024-12-31', ...body }), /überschneidet/);
    assert.ok(make(object, { unit: u, valid_from: '2025-01-01', ...body }).number);
  }
});

test('Konto: IBAN mit Prüfsumme, Anzeige in Vierergruppen und gekürzt, Zuordnung je Zweck', () => {
  refuses(() => make('bank_account', { valid_from: '2015-01-01', holder: 'x', label: 'x', iban: 'DE00370400440532013000' }), /Prüfsumme/);
  const acc = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Miete', iban: 'de89 3704 0044 0532 0130 00' });
  assert.equal(acc.iban, 'DE89 3704 0044 0532 0130 00');
  assert.equal(acc.iban_short, 'DE89 … 3000');
  assert.ok(ibanValid(IBAN));
  assert.equal(ibanShort(IBAN), 'DE89 … 3000');
  assert.equal(ibanGroups(IBAN).length, 27);
  make('account_assignment', { bank_account: acc.number, unit: u, purpose: 'rent' });
  refuses(() => make('account_assignment', { bank_account: acc.number, unit: u, purpose: 'rent' }), /überschneidet/);
  assert.ok(make('account_assignment', { bank_account: acc.number, agreement: a, purpose: 'deposit' }).number);
  refuses(() => r.archive('bank_account', acc.number, v('bank_account', acc.number), me), /Erst Kontozuordnung/);
});

test('Kosten: Posten mit Vorgabe umlagefähig, Summen aus Posten, Grundsteuer nur als Bescheid', () => {
  const cs = make('cost_statement', { unit: u, period_from: '2024-01-01', period_to: '2024-12-31', source: 'weg', status: 'complete',
    children: { cost_item: [{ cost_type: 'water', amount_cents: 10000 }, { cost_type: 'repair', amount_cents: 5000 }, { cost_type: 'income', amount_cents: -200 }] } });
  const d = unitDossier(u).costs[0];
  assert.deepEqual([d.sum_cents, d.allocatable_cents], [14800, 10000]);
  refuses(() => make('cost_item', { cost_statement: cs.number, cost_type: 'property_tax', amount_cents: 1 }), /nur als Bescheid/);
});

test('freigegebene Abrechnung bleibt fest; „freigegeben“ ist nie ein Startwert', () => {
  refuses(() => make('utility_statement', { agreement: a, period_from: '2024-01-01', period_to: '2024-12-31', status: 'released' }), /Vorschau/);
  refuses(() => db.run("INSERT INTO utility_statement (agreement, period_from, period_to, status, created_by, created_at, updated_by, updated_at) VALUES (1, '2020-01-01', '2020-12-31', 'released', 'a', 'a', 'a', 'a')"), /FROZEN/);
  const draft = utility.saveDraft(a, { paid_override_cents: 0, year: 2024 }, me);
  const released = utility.release(draft.statement.number, { version: draft.statement.version, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' }, me);
  const item = r.list('cost_item').items.find((i) => i.cost_type === 'water');
  r.update('cost_item', item.number, { amount_cents: 99000, version: item.version }, me);
  assert.equal(utility.preview(a, { year: 2024 }).result_cents, released.result_cents);
  refuses(() => utility.saveDraft(a, { year: 2024 }, me), /unverändert/);
  refuses(() => utility.release(draft.statement.number, { version: 99 }, me), /bereits freigegeben/);
  refuses(() => r.archive('utility_statement', draft.statement.number, v('utility_statement', draft.statement.number), me), /unverändert/);
  refuses(() => db.run('DELETE FROM utility_line'), /FROZEN/);
  refuses(() => r.update('utility_statement', draft.statement.number, { version: 1 }, me), /Vorschau/);
  refuses(() => utility.preview(a, {}), /Jahr/);
  refuses(() => utility.preview(a, { year: 2023, paid_override_cents: -1 }), /Cent/);
});

test('external_key legt nicht doppelt an; version schützt; Verlauf je Feld ist unveränderlich', () => {
  const one = make('property', { name: 'Zweite', external_key: 'k1' });
  assert.equal(make('property', { name: 'Zweite', external_key: 'k1' }).duplicate, true);
  r.update('property', one.number, { name: 'Umbenannt', version: 1 }, me);
  refuses(() => r.update('property', one.number, { name: 'x', version: 1 }, me), /inzwischen geändert/);
  refuses(() => r.update('property', one.number, { name: 'x' }, me), /version fehlt/);
  const history = r.get('property', one.number).events;
  assert.deepEqual([history[0].field, history[0].old_value, history[0].new_value], ['name', 'Zweite', 'Umbenannt']);
  refuses(() => db.run("UPDATE events SET new_value = 'x'"), /unveränderlich/);
  refuses(() => db.run('DELETE FROM events'), /unveränderlich/);
});

test('archivieren statt löschen: Teile gehen mit und kommen zurück, Verweise sperren', () => {
  refuses(() => r.archive('property', p, v('property', p), me), /Erst Gebäude/);
  const x = make('unit', { building: b, unit_no: 'K 1', kind: 'cellar' }).number;
  const ag = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: x, role: 'cellar' }], term: [{ kind: 'other', amount_cents: 100, valid_from: '2024-01-01' }] } }).number;
  refuses(() => r.archive('unit', x, v('unit', x), me), /Erst Einheit im Mietverhältnis/);
  r.archive('agreement', ag, v('agreement', ag), me);
  assert.equal(r.list('term', { agreement: ag }).total, 0);
  refuses(() => r.update('agreement', ag, { note: 'x', version: r.get('agreement', ag).version }, me), /wiederherstellen/);
  r.restore('agreement', ag, v('agreement', ag), me);
  assert.equal(r.list('term', { agreement: ag }).total, 1);
  assert.equal(r.list('agreement_unit', { agreement: ag }).total, 1);
});

test('Listen: kleines Standardlimit mit „x von y“, Suche am Server', () => {
  for (let i = 0; i < 30; i += 1) make('property', { name: `Muster ${String(i).padStart(2, '0')}` });
  const all = r.list('property');
  assert.equal(all.items.length, 25);
  assert.match(all.shown, /^25 von \d+$/);
  make('property', { name: 'Sonderfall Nord' });
  assert.deepEqual(r.list('property', { q: 'sonderfall nord' }).items.map((x) => x.name), ['Sonderfall Nord']);
  assert.ok(overview({ limit: 1 }).shown.startsWith('1 von '));
});

test('Related Lists: von der Einheit und vom Gebäude aus alles, Lücken in der Liste', () => {
  make('contract', { building: b, type: 'insurance', title: 'Gebäudeversicherung', notice_months: 3, renewal_months: 12, start_on: '2024-01-01' });
  make('link', { unit: u, kind: 'url', ref: 'https://beispiel.de/expose' });
  const d = unitDossier(u);
  assert.equal(d.building.number, b);
  for (const k of ['agreements', 'charges', 'tax_notices', 'costs', 'contracts', 'assignments', 'accounts', 'roles', 'links', 'events']) assert.ok(d[k].length, k);
  assert.ok(placeDossier(b).units.length >= 2);
  assert.equal(placeDossier(p).buildings[0].number, b);
  const row = overview({ q: 'WE 1' }).items[0];
  assert.equal(row.tenants, 'Max Beispiel, C000002');
  assert.equal(row.cold_rent_cents, 85000);
  const space = overview({ q: 'SP 1' }).items[0];
  assert.deepEqual([space.cold_rent_cents, space.advance_cents], [null, null], 'Miete steht nur einmal, an der Wohnung');
  assert.ok(row.gaps.some((g) => /Hausgeldabrechnung \d{4} fehlt/.test(g)));
  assert.equal(overview({ gaps: '1', kind: 'parking' }).total, 0, 'property tax is not missed for a parking space without any notice');
});

test('Felder und Stammdaten: je Objekt abfragbar, für Werkzeuge ohne Objekt kurz', () => {
  assert.ok(schema('cost_item').masters.cost_types.length > 17);
  assert.ok(JSON.stringify(schema(undefined, true)).length < 1500);
  assert.ok(schema().objects.unit.fields.building);
  refuses(() => schema('x'), /Unbekanntes Objekt/);
});

test('berechnet: Status des Mietverhältnisses und nächster Kündigungstermin', () => {
  assert.equal(agreementStatus({ draft: 1 }), 'Entwurf');
  assert.equal(agreementStatus({ end_on: '2024-01-01' }, '2025-01-01'), 'Beendet');
  assert.equal(agreementStatus({ terminated_on: '2025-01-01', end_on: '2025-12-31' }, '2025-06-01'), 'Gekündigt');
  assert.equal(agreementStatus({}, '2025-06-01'), 'Aktiv');
  assert.equal(addMonths('2025-01-31', 1), '2025-02-28');
  assert.deepEqual(nextCancel({ notice_months: 3, renewal_months: 12, start_on: '2024-01-01' }, '2025-10-15'), { cancel_by: '2026-09-30', ends_on: '2026-12-31' });
  assert.equal(nextCancel({ notice_months: 3, end_on: '2024-12-31' }, '2025-01-01'), null);
  assert.equal(nextCancel({ notice_months: 3 }), null);
});
