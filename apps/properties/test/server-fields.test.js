/** The page only shows: what it needs for payments, heating sources, management change, locked IBANs and managers comes as fields. Invented data only. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { flat, make: made, records, utility, me, closeDb, one } = require('./review-helpers');
const payments = require('../lib/payments');
const weg = require('../lib/weg');
const { dossier } = require('../lib/dossier');
const { today, addDays } = require('../lib/dates');

after(() => closeDb());
const make = (object, body) => made(object, body).number;
const change = (object, ref, body) => records.update(object, ref, { ...body, version: records.get(object, ref).version }, me);
const year = Number(today().slice(0, 4));
const iban = (k) => { const b = `37040044${String(k).padStart(10, '0')}`; return `DE${String(98n - (BigInt(`${b}131400`) % 97n)).padStart(2, '0')}${b}`; };
let k = 100;
const account = (more = {}) => { k += 1; return make('bank_account', { holder: 'Erika Mustermann', label: `Konto ${k}`, iban: iban(k), valid_from: '2015-01-01', ...more }); };
const wegAccount = (property, more = {}) => account({ kind: 'weg', weg_property: property, weg_purpose: 'house_money', ...more });
const charge = (unit, amount_cents) => make('charge', { unit, kind: 'house_money', amount_cents, valid_from: `${year - 2}-01-01`, resolved_on: `${year - 3}-12-01`, status: 'resolved', document_ref: 'D000001' });
const contractOf = (unit) => records.list('contract', { q: 'Hausgeld' }).items.find((c) => c.unit === unit).number;
const rowOf = async (unit) => (await payments.load(me)).rows.find((r) => r.obligations.some((o) => o.unit === unit && o.object === 'contract'));

test('payments: each hint names amount, day and account as fields', async () => {
  const f = flat();
  const first = wegAccount(f.property);
  charge(f.unit, 30000);
  const pay = account({ valid_to: addDays(today(), 30) });
  const order = make('standing_order', { contract: contractOf(f.unit), method: 'standing_order', pay_account: pay, payee_account: first, amount_cents: 25000, interval: 'monthly', execution_day: 1, valid_from: `${year - 2}-01-01` });
  const from = addDays(today(), -10);
  const next = weg.change(f.property, { from, iban: iban(900) }, me).account.number;
  const r = await rowOf(f.unit);
  const note = (code) => r.notices.find((n) => n.code === code);
  assert.deepEqual([note('adjust_amount').target_cents, note('adjust_amount').from, note('adjust_amount').order], [30000, today(), order]);
  assert.deepEqual([note('adjust_payee').account, note('adjust_payee').from, note('adjust_payee').order], [next, from, order]);
  assert.deepEqual([note('pay_account_ends').account, note('pay_account_ends').order], [pay, order]);
  for (const code of ['adjust_amount', 'adjust_payee', 'pay_account_ends']) assert.deepEqual([note(code).todo, note(code).confirmable], [true, true], code);
});

test('preview: the heating of each source in one answer, and whether one has to be chosen', () => {
  const f = flat({ items: [{ cost_type: 'water', amount_cents: 36500 }, { cost_type: 'combined_heating', amount_cents: 73000, co2_landlord_cents: 0 }] });
  const single = utility.preview(f.agreement, { year: 2025 });
  assert.deepEqual([single.heating_sources, single.heating_choice_needed], [[], false]);
  make('cost_statement', { unit: f.unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'meter', status: 'complete', children: { cost_item: [{ cost_type: 'heating', amount_cents: 90000, co2_landlord_cents: 0 }] } });
  const open = utility.preview(f.agreement, { year: 2025 });
  assert.equal(open.heating_choice_needed, true);
  assert.deepEqual(open.heating_sources.map((s) => [s.source, s.label, s.amount_cents]), [['weg', 'Hausgeldabrechnung der WEG', 73000], ['meter', 'Messdienst', 90000]]);
  const chosen = utility.preview(f.agreement, { year: 2025, heating_source: 'meter' });
  assert.equal(chosen.heating_choice_needed, false);
  assert.equal(chosen.heating_source_label, 'Messdienst');
  assert.equal(chosen.heating_sources.length, 2);
  assert.equal(chosen.heating_sources[1].result_cents, chosen.result_cents);
});

test('management change: the preview comes from the change itself and writes nothing', () => {
  const f = flat();
  wegAccount(f.property);
  make('contract', { property: f.property, type: 'management', title: 'Verwaltervertrag', provider_ref: 'C000005', provider_label: 'Beispiel Hausverwaltung', start_on: '2020-01-01' });
  make('property_role', { property: f.property, role: 'manager', contact_ref: 'C000005', contact_label: 'Beispiel Hausverwaltung' });
  const count = () => ['contract', 'property_role', 'bank_account', 'events'].map((t) => one(`SELECT count(*) AS n FROM ${t}`).n);
  const before = count();
  const input = { from: `${year + 1}-01-01`, manager_ref: 'C000021', manager_label: 'Neue Beispielverwaltung', iban: iban(901) };
  const out = weg.change(f.property, { ...input, preview: true }, me);
  assert.deepEqual(count(), before);
  assert.deepEqual([out.preview, out.from, out.end_on], [true, `${year + 1}-01-01`, `${year}-12-31`]);
  assert.match(out.ends.join(' | '), /^Vertrag Verwaltervertrag \(Beispiel Hausverwaltung\) \| Verwaltung Beispiel Hausverwaltung \| Hausgeld-Konto Konto \d+, DE/);
  assert.match(out.starts.join(' | '), /^Verwaltung Neue Beispielverwaltung \| Verwaltervertrag \| Hausgeld-Konto DE\d\d 3704 /);
  assert.throws(() => weg.change(f.property, { from: '2015-01-01', iban: iban(902), preview: true }, me), (e) => e.status === 409 && e.field === 'from');
  const done = weg.change(f.property, input, me);
  assert.deepEqual([done.ends, done.starts], [out.ends, out.starts]);
});

test('bank account: iban_locked says the same as the refusal on saving', () => {
  const f = flat();
  const free = wegAccount(f.property);
  const confirmed = wegAccount(flat().property, { phone_confirmed_on: '2025-01-10' });
  const used = account();
  make('account_assignment', { bank_account: used, purpose: 'rent', unit: f.unit });
  const plain = account({ phone_confirmed_on: '2025-01-10' });
  let n = 950;
  for (const [ref, locked, reason] of [[free, false, null], [confirmed, true, /bestätigt.*Neues Konto ab/], [used, true, /in Benutzung.*beenden/], [plain, false, null]]) {
    const a = records.get('bank_account', ref);
    assert.equal(a.iban_locked, locked, ref);
    if (reason) assert.match(a.iban_lock_reason, reason); else assert.equal(a.iban_lock_reason, null);
    assert.equal(a.weg_locked, ref === confirmed);
    n += 1;
    if (locked) assert.throws(() => change('bank_account', ref, { iban: iban(n) }), /IBAN/); else change('bank_account', ref, { iban: iban(n) });
  }
});

test('house money contract and WEG name their management of today', () => {
  const f = flat();
  wegAccount(f.property);
  charge(f.unit, 30000);
  make('property_role', { property: f.property, role: 'manager', contact_ref: 'C000005', contact_label: 'Alte Beispielverwaltung', valid_to: '2020-12-31' });
  make('property_role', { property: f.property, role: 'manager', contact_ref: 'C000021', contact_label: 'Neue Beispielverwaltung', valid_from: '2021-01-01' });
  assert.deepEqual(dossier('contract', contractOf(f.unit)).managers, ['Neue Beispielverwaltung']);
  assert.deepEqual(dossier('property', f.property).managers, ['Neue Beispielverwaltung']);
});
