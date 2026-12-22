'use strict';
/** Objects of the estate: property → building → unit, roles, money of a unit, contracts and accounts. */
const { f, validity, target } = require('./fields');
const euro = require('../format').euro;

const PLACE = ['property', 'building', 'unit'];

module.exports = {
  property: { prefix: 'P', label: 'Liegenschaft', title: (r) => r.name, fields: {
    name: f.text('Name', { required: true }), weg_name: f.text('WEG-Bezeichnung'), property_no: f.text('Liegenschaftsnummer'), mea_total: f.real('Gesamt-MEA', { min: 0 }), note: f.text('Notiz'),
  } },
  building: { prefix: 'B', label: 'Gebäude', title: (r) => r.name || `${r.street} ${r.house_no}`.trim(), fields: {
    property: f.ref('Liegenschaft', { ref: 'property', required: true }), name: f.text('Name'), street: f.text('Straße', { required: true }), house_no: f.text('Hausnummer'),
    zip: f.text('PLZ'), city: f.text('Ort'), year_built: f.int('Baujahr', { min: 1500 }),
  } },
  unit: { prefix: 'U', label: 'Einheit', title: (r) => r.unit_no, unique: [['building', 'unit_no', 'kind'], ['finance_unit_key']], permanent: ['finance_unit_key'], fields: {
    building: f.ref('Gebäude', { ref: 'building', required: true }), unit_no: f.text('Nummer', { required: true }), kind: f.master('Art', { master: 'unit_kinds', required: true }),
    location: f.text('Lage'), area_sqm: f.real('Wohnfläche m²', { min: 0 }), rooms: f.real('Zimmer', { min: 0 }), mea: f.real('MEA', { min: 0 }),
    usage: f.enum('Nutzung ohne Mietverhältnis', { values: { rented: 'Vermietet', own_use: 'Eigennutzung', vacant: 'Leerstand' }, fallback: 'vacant' }),
    meter_user_no: f.text('Nutzernummer Messdienst'), purchase_date: f.date('Kaufdatum'), purchase_price_cents: f.cents('Kaufpreis'), finance_unit_key: f.text('Finanz-Kennung'),
  } },
  property_role: { prefix: 'PR', label: 'Rolle', title: (r) => r.contact_label || r.contact_ref, exactlyOne: PLACE, noOverlap: ['property', 'building', 'unit', 'role', 'contact_ref'], fields: {
    ...target(PLACE), role: f.master('Rolle', { master: 'roles', scope: 'property', required: true }), contact_ref: f.contact('Kontakt', { required: true }),
    contact_label: f.text('Name laut Kontakte'), share_pct: f.real('Anteil %', { min: 0, max: 100 }), ...validity(false),
  } },
  charge: { prefix: 'UC', label: 'Hausgeld', title: (r) => euro(r.amount_cents), noOverlap: ['unit', 'kind'], succeeds: ['unit', 'kind'], fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), kind: f.enum('Art', { values: { house_money: 'Hausgeld ohne Rücklage', reserve: 'Rücklage' }, required: true }),
    amount_cents: f.cents('Betrag monatlich', { required: true }), ...validity(true), reason: f.text('Grund'),
  } },
  tax_notice: { prefix: 'TX', label: 'Grundsteuerbescheid', title: (r) => `${euro(r.annual_cents)} je Jahr`, noOverlap: ['unit'], succeeds: ['unit'], fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), annual_cents: f.cents('Jahresbetrag', { required: true }), ...validity(true), notice_date: f.date('Bescheiddatum'), document_ref: f.doc('Beleg (DMS)'),
  } },
  contract: { prefix: 'SC', label: 'Vertrag', title: (r) => r.title, exactlyOne: PLACE, unique: [['finance_ref']], permanent: ['finance_ref'], fields: {
    ...target(PLACE), type: f.master('Art', { master: 'contract_types', required: true }), title: f.text('Titel', { required: true }), provider_ref: f.contact('Anbieter'), provider_label: f.text('Anbieter laut Kontakte'),
    contract_no: f.text('Vertragsnummer'), start_on: f.date('Beginn'), end_on: f.date('Ende'), notice_months: f.int('Kündigungsfrist in Monaten', { min: 0 }), renewal_months: f.int('Verlängerung in Monaten', { min: 1 }),
    cost_cents: f.cents('Kosten'), interval: f.enum('Turnus', { values: { monthly: 'monatlich', quarterly: 'vierteljährlich', half_year: 'halbjährlich', yearly: 'jährlich', once: 'einmalig' } }),
    allocatable: f.bool('Umlagefähig'), finance_ref: f.text('Finanz-Vertragsnummer'),
  } },
  bank_account: { prefix: 'BA', label: 'Konto', title: (r) => r.label, unique: [['iban']], accepts: ['account_assignment'], fields: {
    holder: f.text('Inhaber', { required: true }), label: f.text('Bezeichnung', { required: true }), iban: f.iban('IBAN', { required: true }), note: f.text('Notiz'),
  } },
  account_assignment: { prefix: 'BZ', label: 'Kontozuordnung', title: (r) => r.purpose, exactlyOne: [...PLACE, 'agreement'], noOverlap: ['bank_account', 'property', 'building', 'unit', 'agreement', 'purpose'], fields: {
    bank_account: f.ref('Konto', { ref: 'bank_account', required: true }), ...target([...PLACE, 'agreement']), purpose: f.master('Zweck', { master: 'account_purposes', required: true }), ...validity(false),
  } },
};
