'use strict';
/** Example data for the browser test and the screenshots. Invented names, addresses and numbers only. */
module.exports = function seed(me) {
  const r = require('../lib/records');
  const make = (object, body) => r.create(object, body, me).number;
  const last = new Date().getFullYear() - 1;
  const property = make('property', { name: 'WEG Musterstraße', weg_name: 'WEG Musterstraße 3a', property_no: '0001', mea_total: 1000 });
  const building = make('building', { property, street: 'Musterstraße', house_no: '3a', zip: '10115', city: 'Berlin', year_built: 1912 });
  const second = make('building', { property, street: 'Beispielweg', house_no: '7', city: 'Berlin' });
  const unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat', location: '2. OG links', area_sqm: 68.5, rooms: 2.5, mea: 54.2 });
  const parking = make('unit', { building, unit_no: 'SP 3', kind: 'parking' });
  make('unit', { building: second, unit_no: 'WE 2', kind: 'flat', area_sqm: 41 });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: `${last - 2}-03-01`, delivery: 'email', children: {
    deposit: [{ kind: 'cash', target_cents: 210000 }],
    agreement_unit: [{ unit, role: 'main' }, { unit: parking, role: 'parking' }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }, { role: 'tenant_co', contact_ref: 'C000002', contact_label: 'Max Beispiel' }],
    term: [{ kind: 'cold_rent', amount_cents: 72000, valid_from: `${last - 2}-03-01`, reason: 'initial' }, { kind: 'parking', amount_cents: 6000, valid_from: `${last - 2}-03-01` },
      { kind: 'service_advance', amount_cents: 14000, valid_from: `${last - 2}-03-01` }, { kind: 'heating_advance', amount_cents: 9000, valid_from: `${last - 2}-03-01` }] } });
  make('term', { agreement, kind: 'service_advance', amount_cents: 15500, valid_from: `${last}-07-01`, reason: 'after_statement' });
  make('charge', { unit, kind: 'house_money', amount_cents: 26500, valid_from: `${last}-01-01`, status: 'resolved', resolved_on: `${last - 1}-12-01`, document_ref: 'D000001' });
  make('charge', { unit, kind: 'reserve', amount_cents: 6800, valid_from: `${last}-01-01`, status: 'resolved', resolved_on: `${last - 1}-12-01`, document_ref: 'D000001' });
  make('tax_notice', { unit, annual_cents: 24360, valid_from: `${last}-01-01`, notice_date: `${last}-01-20` });
  make('cost_statement', { unit, period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'weg', status: 'partial', house_money_due_cents: 318000, children: { cost_item: [
    { cost_type: 'combined_heating', amount_cents: 112000, co2_landlord_cents: 4210 }, { cost_type: 'water', amount_cents: 38650 }, { cost_type: 'caretaker', amount_cents: 29400 }, { cost_type: 'management_fee', amount_cents: 33600 }] } });
  make('contract', { building, type: 'insurance', title: 'Gebäudeversicherung', provider_ref: 'C000007', provider_label: 'Beispiel Versicherung AG', cost_cents: 184000, interval: 'yearly', notice_months: 3, renewal_months: 12, start_on: `${last}-01-01` });
  const account = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000' });
  make('account_assignment', { bank_account: account, unit, purpose: 'rent' });
  make('property_role', { property, role: 'manager', contact_ref: 'C000008', contact_label: 'Beispiel Hausverwaltung' });
  make('property_role', { unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Erika Mustermann', share_pct: 100 });
};

/**
 * On top of the base data, for the lists and record pages: deposits with bookings, claims and accounts, contracts with
 * payment data, an ended agreement. Unit U-0001 keeps its costs, the vacant flat stays vacant.
 */
module.exports.more = function more(me) {
  const r = require('../lib/records');
  const make = (object, body) => r.create(object, body, me).number;
  const last = new Date().getFullYear() - 1;
  const deposits = make('bank_account', { valid_from: '2015-01-01', holder: 'Erika Mustermann', label: 'Kautionskonto', iban: 'DE02120300000000202051', kind: 'deposit', bank_name: 'Beispielbank', bic: 'BYLADEM1001' });
  r.update('deposit', 'KT-0001', { bank_account: deposits, due_on: `${last - 2}-03-01`, installments: 3, version: r.get('deposit', 'KT-0001').version }, me);
  make('deposit_movement', { deposit: 'KT-0001', kind: 'payment', amount_cents: 140000, booked_on: `${last - 2}-03-01`, to_account: deposits });
  make('deposit_movement', { deposit: 'KT-0001', kind: 'payment', amount_cents: 70000, booked_on: `${last - 2}-04-01`, to_account: deposits });
  make('deposit_movement', { deposit: 'KT-0001', kind: 'interest', amount_cents: 1250, booked_on: `${last}-12-31`, to_account: deposits });
  make('deposit_claim', { deposit: 'KT-0001', reason: 'utilities', year: last, amount_cents: 25000, basis: 'Nebenkosten noch nicht abgerechnet' });
  make('account_assignment', { bank_account: deposits, building: 'B-0001', purpose: 'deposit' });

  const flat = make('unit', { building: 'B-0001', unit_no: 'WE 5', kind: 'flat', location: '3. OG rechts', area_sqm: 54, rooms: 2 });
  const gone = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: `${last - 4}-01-01`, end_on: `${last}-03-31`, terminated_on: `${last - 1}-12-15`, children: {
    deposit: [{ kind: 'cash', target_cents: 150000, bank_account: deposits }], agreement_unit: [{ unit: flat, role: 'main' }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000003', contact_label: 'Paula Muster-Langenfeld-Beispielhausen' }],
    term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: `${last - 4}-01-01` }] } });
  const held = r.list('deposit', { agreement: gone }).items[0].number;
  make('deposit_movement', { deposit: held, kind: 'payment', amount_cents: 150000, booked_on: `${last - 4}-01-05`, to_account: deposits });
  const next = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: `${last}-05-01`, end_on: `${last + 3}-04-30`, signed_on: `${last}-03-20`, keys_count: 3, minor_repair_cents: 10000, special_terms: 'Haustiere nach Absprache', children: {
    agreement_unit: [{ unit: flat, role: 'main' }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000004', contact_label: 'Moritz Beispiel' }],
    term: [{ kind: 'cold_rent', amount_cents: 61000, valid_from: `${last}-05-01` }, { kind: 'service_advance', amount_cents: 12000, valid_from: `${last}-05-01` }] } });
  make('deposit', { agreement: next, kind: 'guarantee', target_cents: 183000, guarantor_ref: 'C000005', guarantor_label: 'Beispiel Bürgschaftsbank' });
  make('contract', { unit: flat, type: 'power', title: 'Allgemeinstrom Treppenhaus und Keller', provider_label: 'Beispiel Stadtwerke', provider_ref: 'C000006', contract_no: 'V-000123', customer_no: 'K-4711', cost_cents: 4500, interval: 'monthly',
    payment_method: 'direct_debit', pay_account: 'BA-0001', start_on: `${last - 1}-02-01`, notice_months: 1, renewal_months: 1, last_check_on: `${last - 1}-02-01`, check_interval_months: 12 });
  make('contract', { property: 'P-0001', type: 'management', title: 'Verwaltervertrag', provider_label: 'Beispiel Hausverwaltung', provider_ref: 'C000008', cost_cents: 34000, interval: 'quarterly', payment_method: 'standing_order', pay_account: 'BA-0001', start_on: `${last}-01-01`, end_on: `${last + 2}-12-31`, notice_months: 6 });
};
