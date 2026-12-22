'use strict';
/** Example data for the browser test and the screenshots. Invented names, addresses and numbers only. */
module.exports = function seed(me) {
  const r = require('../lib/records');
  const make = (object, body) => r.create(object, body, me).number;
  const last = new Date().getFullYear() - 1;
  const property = make('property', { name: 'WEG Musterstraße', weg_name: 'WEG Musterstraße 3a', property_no: '0001', mea_total: 1000 });
  const building = make('building', { property, street: 'Musterstraße', house_no: '3a', zip: '10115', city: 'Berlin', year_built: 1912 });
  const second = make('building', { property, street: 'Beispielweg', house_no: '7', city: 'Berlin' });
  const unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat', usage: 'rented', location: '2. OG links', area_sqm: 68.5, rooms: 2.5, mea: 54.2 });
  const parking = make('unit', { building, unit_no: 'SP 3', kind: 'parking', usage: 'rented' });
  make('unit', { building: second, unit_no: 'WE 2', kind: 'flat', usage: 'vacant', area_sqm: 41 });
  const agreement = make('agreement', { start_on: `${last - 2}-03-01`, deposit_cents: 210000, deposit_kind: 'cash', delivery: 'email', children: {
    agreement_unit: [{ unit, role: 'main' }, { unit: parking, role: 'parking' }],
    agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Erika Mustermann' }, { role: 'tenant_co', contact_ref: 'C000002', contact_label: 'Max Beispiel' }],
    term: [{ kind: 'cold_rent', amount_cents: 72000, valid_from: `${last - 2}-03-01`, reason: 'initial' }, { kind: 'parking', amount_cents: 6000, valid_from: `${last - 2}-03-01` },
      { kind: 'service_advance', amount_cents: 14000, valid_from: `${last - 2}-03-01` }, { kind: 'heating_advance', amount_cents: 9000, valid_from: `${last - 2}-03-01` }] } });
  make('term', { agreement, kind: 'service_advance', amount_cents: 15500, valid_from: `${last}-07-01`, reason: 'after_statement' });
  make('charge', { unit, kind: 'house_money', amount_cents: 26500, valid_from: `${last}-01-01` });
  make('charge', { unit, kind: 'reserve', amount_cents: 6800, valid_from: `${last}-01-01` });
  make('tax_notice', { unit, annual_cents: 24360, valid_from: `${last}-01-01`, notice_date: `${last}-01-20` });
  make('cost_statement', { unit, period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'weg', status: 'partial', house_money_due_cents: 318000, children: { cost_item: [
    { cost_type: 'combined_heating', amount_cents: 112000, co2_landlord_cents: 4210 }, { cost_type: 'water', amount_cents: 38650 }, { cost_type: 'caretaker', amount_cents: 29400 }, { cost_type: 'management_fee', amount_cents: 33600 }] } });
  make('contract', { building, type: 'insurance', title: 'Gebäudeversicherung', provider_ref: 'C000007', provider_label: 'Beispiel Versicherung AG', cost_cents: 184000, interval: 'yearly', notice_months: 3, renewal_months: 12, start_on: `${last}-01-01`, allocatable: true });
  const account = make('bank_account', { holder: 'Erika Mustermann', label: 'Mietkonto', iban: 'DE89370400440532013000' });
  make('account_assignment', { bank_account: account, unit, purpose: 'rent' });
  make('property_role', { property, role: 'manager', contact_ref: 'C000008', contact_label: 'Beispiel Hausverwaltung' });
  make('property_role', { unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Erika Mustermann', share_pct: 100 });
};
