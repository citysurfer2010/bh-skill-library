'use strict';
/** Objects of letting and billing: agreement with units, parties and terms; cost statement → items → utility statement → lines. */
const { f, validity, target } = require('./fields');
const { MASTERS, ALLOCATION_KEYS } = require('./masters');
const { euro, date } = require('../format');

const masterLabel = (table, key) => MASTERS[table].find((m) => m[0] === key)?.[1] || key;
const period = (r) => `${date(r.period_from)} bis ${date(r.period_to)}`;

module.exports = {
  agreement: { prefix: 'RA', label: 'Mietverhältnis', title: (r) => `Mietverhältnis ab ${date(r.start_on)}`, fields: {
    start_on: f.date('Beginn', { required: true }), end_on: f.date('Ende'), terminated_on: f.date('Kündigung am'), draft: f.bool('Entwurf'),
    deposit_cents: f.cents('Kaution'), deposit_kind: f.enum('Art der Kaution', { values: { cash: 'Barkaution', savings_book: 'Sparbuch', guarantee: 'Bürgschaft', none: 'Keine' } }),
    deposit_received_on: f.date('Kaution eingegangen'), deposit_returned_on: f.date('Kaution ausgezahlt'),
    delivery: f.enum('Versand der Abrechnung', { values: { post: 'Post', email: 'E-Mail' } }), forwarding_address: f.text('Nachsendeanschrift'), note: f.text('Notiz'),
  } },
  agreement_unit: { prefix: 'AU', label: 'Einheit im Mietverhältnis', title: (r) => masterLabel('roles', r.role), partOf: 'agreement', fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), unit: f.ref('Einheit', { ref: 'unit', required: true }), role: f.master('Rolle', { master: 'roles', scope: 'occupancy', required: true }), ...validity(false),
  } },
  agreement_party: { prefix: 'AP', label: 'Vertragspartei', title: (r) => r.contact_label || r.contact_ref, partOf: 'agreement', noOverlap: ['agreement', 'contact_ref'], fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), role: f.master('Rolle', { master: 'roles', scope: 'agreement', required: true }),
    contact_ref: f.contact('Kontakt', { required: true }), contact_label: f.text('Name laut Kontakte'), ...validity(false),
  } },
  term: { prefix: 'RT', label: 'Vertragsposition', title: (r) => `${masterLabel('term_types', r.kind)} ${euro(r.amount_cents)}`, partOf: 'agreement', noOverlap: ['agreement', 'kind'], succeeds: ['agreement', 'kind'], fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), kind: f.master('Art', { master: 'term_types', required: true }), amount_cents: f.cents('Betrag monatlich', { required: true }), ...validity(true),
    reason: f.enum('Grund', { values: { initial: 'Vertragsbeginn', step: 'Staffel', index: 'Index', agreement: 'Vereinbarung', after_statement: 'Anpassung nach Abrechnung' } }),
  } },
  cost_statement: { prefix: 'CS', label: 'Hausgeldabrechnung', title: period, unique: [['unit', 'period_from', 'period_to', 'source']], fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), period_from: f.date('Zeitraum von', { required: true }), period_to: f.date('Zeitraum bis', { required: true }),
    source: f.enum('Quelle', { values: { weg: 'Hausgeldabrechnung der WEG', meter: 'Messdienst', own: 'Eigene Belege' }, required: true }), statement_date: f.date('Datum der Abrechnung'), document_ref: f.doc('Beleg (DMS)'),
    status: f.enum('Status', { values: { open: 'Offen', partial: 'Teilweise', complete: 'Vollständig' }, required: true }), house_money_due_cents: f.cents('Hausgeld-Soll'), note: f.text('Notiz'),
  } },
  cost_item: { prefix: 'CI', label: 'Kostenposten', title: (r) => euro(r.amount_cents), partOf: 'cost_statement', fields: {
    cost_statement: f.ref('Hausgeldabrechnung', { ref: 'cost_statement', required: true }), cost_type: f.master('Kostenart', { master: 'cost_types', required: true }),
    amount_cents: f.cents('Betrag', { required: true, signed: true }), allocatable: f.bool('Umlagefähig', { auto: 'laut Kostenart' }), allocation_key: f.enum('Verteilerschlüssel', { values: ALLOCATION_KEYS }),
    co2_landlord_cents: f.cents('CO2-Anteil Vermieter'), co2_deducted: f.bool('Betrag ist bereits ohne CO2-Anteil'),
    heating_part_cents: f.cents('Davon Heizung (bei Sammelposten)', { signed: true }), document_ref: f.doc('Beleg (DMS)'), note: f.text('Notiz'),
  } },
  utility_statement: { prefix: 'NK', label: 'Nebenkostenabrechnung', title: period, unique: [['agreement', 'period_from', 'period_to', 'revision'], ['corrects']], readonly: true, fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), period_from: f.date('Zeitraum von', { required: true }), period_to: f.date('Zeitraum bis', { required: true }),
    paid_override_cents: f.cents('Tatsächlich gezahlt'), heating_override_cents: f.cents('Tatsächlicher Heizkostenanteil'),
    status: f.enum('Status', { values: { draft: 'Entwurf', released: 'Freigegeben' }, required: true }), result_cents: f.cents('Ergebnis', { signed: true }),
    revision: f.int('Fassung', { required: true }), corrects: f.ref('Korrigiert', { ref: 'utility_statement' }),
    heating_method: f.enum('Heizkosten im Teiljahr', { values: { reading: 'Zwischenablesung', degree_days: 'Gradtage', days: 'Tage' } }),
    heating_override_co2_deducted: f.bool('Ablesewert ist bereits ohne CO2-Anteil'), tenant_names: f.text('Mieter'), address: f.text('Anschrift'), cancel_reason: f.text('Storniert, weil'),
  } },
  utility_line: { prefix: 'NL', label: 'Position', title: (r) => r.label, partOf: 'utility_statement', readonly: true, fields: {
    utility_statement: f.ref('Nebenkostenabrechnung', { ref: 'utility_statement', required: true }), position: f.int('Reihenfolge', { required: true }), kind: f.text('Art', { required: true }),
    label: f.text('Bezeichnung', { required: true }), base_cents: f.cents('Ausgangsbetrag', { signed: true }), numerator: f.int('Tage'), denominator: f.int('von'), amount_cents: f.cents('Betrag', { required: true, signed: true }), way: f.text('Rechenweg'),
  } },
  link: { prefix: 'LK', label: 'Verweis', title: (r) => r.label || r.ref, exactlyOne: ['property', 'unit', 'agreement'], unique: [['property', 'kind', 'ref'], ['unit', 'kind', 'ref'], ['agreement', 'kind', 'ref']], fields: {
    ...target(['property', 'unit', 'agreement']), kind: f.enum('Art', { values: { contact: 'Kontakt', document: 'Dokument', case: 'Vorgang', drive_file: 'Drive-Datei', url: 'Link' }, required: true }), ref: f.text('Kennung oder Adresse', { required: true }), label: f.text('Bezeichnung'),
  } },
};
