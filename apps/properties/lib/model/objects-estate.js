'use strict';
/** Objects of the estate: property → building → unit, roles, money of a unit, contracts and accounts. */
const { f, validity, target, payment, INTERVALS } = require('./fields');
const euro = require('../format').euro;

const PLACE = ['property', 'building', 'unit'];

module.exports = {
  property: { prefix: 'P', label: 'Liegenschaft', title: (r) => r.name, fields: {
    name: f.text('Name', { required: true }), weg_name: f.text('WEG-Bezeichnung'), property_no: f.text('Liegenschaftsnummer'), mea_total: f.real('Gesamt-MEA', { min: 0 }), note: f.text('Notiz'),
  } },
  building: { prefix: 'B', label: 'Gebäude', title: (r) => r.name || `${r.street} ${r.house_no}`.trim(), fields: {
    property: f.ref('Liegenschaft', { ref: 'property', required: true }), name: f.text('Name'), street: f.text('Straße', { required: true }), house_no: f.text('Hausnummer'),
    zip: f.text('PLZ'), city: f.text('Ort'), year_built: f.int('Baujahr', { min: 1500 }),
    heating_kind: f.enum('Heizungsart', { values: { gas: 'Gas', oil: 'Öl', district: 'Fernwärme', heat_pump: 'Wärmepumpe', pellets: 'Pellets', electric: 'Strom', other: 'Sonstige' } }),
    energy_certificate_until: f.date('Energieausweis gültig bis'),
    energy_certificate_type: f.enum('Art des Energieausweises', { values: { demand: 'Bedarfsausweis', consumption: 'Verbrauchsausweis' } }),
    energy_class: f.enum('Effizienzklasse', { values: { a_plus: 'A+', a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G', h: 'H' } }),
    energy_value: f.real('Energiekennwert kWh/(m²·a)', { min: 0 }), listed: f.bool('Denkmalschutz', { auto: 'Keine Angabe' }),
    heating_scope: f.enum('Heizung', { values: { central: 'Zentral', floor: 'Etage' } }), note: f.text('Notiz'),
  } },
  unit: { prefix: 'U', label: 'Einheit', title: (r) => r.unit_no, unique: [['building', 'unit_no', 'kind'], ['finance_unit_key']], permanent: ['finance_unit_key'], fields: {
    building: f.ref('Gebäude', { ref: 'building', required: true }), unit_no: f.text('Nummer', { required: true }), kind: f.master('Art', { master: 'unit_kinds', required: true }),
    location: f.text('Lage'), area_sqm: f.real('Wohnfläche m²', { min: 0 }), rooms: f.real('Zimmer', { min: 0 }), mea: f.real('MEA', { min: 0 }),
    // let or vacant is always computed from the agreements
    usage: f.enum('Nutzung ohne Mietverhältnis', { values: { own_use: 'Eigennutzung' } }),
    legal_form: f.enum('Rechtsform (Stellplatz, Keller)', { values: { part_ownership: 'Teileigentum', special_use: 'Sondernutzungsrecht', none: 'Ohne eigenes Recht' },
      check: '"legal_form" IS NULL OR "kind" IN (\'parking\', \'cellar\')' }),
    floor: f.text('Stockwerk'), bathrooms: f.int('Bäder', { min: 0 }), balcony: f.bool('Balkon', { auto: 'Keine Angabe' }),
    fitted_kitchen: f.bool('Einbauküche', { auto: 'Keine Angabe' }), cellar_no: f.text('Kellernummer'),
    land_register_court: f.text('Amtsgericht'), land_register_district: f.text('Grundbuch von'), land_register_sheet: f.text('Blatt'),
    belongs_to: f.ref('Gehört zu Einheit', { ref: 'unit' }), meter_user_no: f.text('Nutzernummer Messdienst'), purchase_date: f.date('Kauf: Übergang von Nutzen und Lasten'), purchase_price_cents: f.cents('Kaufpreis'), finance_unit_key: f.text('Finanz-Kennung'), note: f.text('Notiz'),
  } },
  property_role: { prefix: 'PR', label: 'Rolle', title: (r) => r.contact_label || r.contact_ref, exactlyOne: PLACE, noOverlap: ['property', 'building', 'unit', 'role', 'contact_ref'], fields: {
    ...target(PLACE), role: f.master('Rolle', { master: 'roles', scope: 'property', required: true }), contact_ref: f.contact('Kontakt', { required: true }),
    contact_label: f.text('Name laut Kontakte'), share_pct: f.real('Anteil %', { min: 0, max: 100 }), ...validity(false), note: f.text('Notiz'),
  } },
  charge: { prefix: 'UC', label: 'Hausgeld', title: (r) => euro(r.amount_cents), noOverlap: ['unit', 'kind'], succeeds: ['unit', 'kind'], pending: { field: 'status', value: 'draft' }, fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), kind: f.enum('Art', { values: { house_money: 'Hausgeld ohne Rücklage', reserve: 'Rücklage', special_levy: 'Sonderumlage (einmalig)' }, required: true }),
    amount_cents: f.cents('Betrag (monatlich, Sonderumlage einmalig)', { required: true }), ...validity(true), reason: f.text('Grund'), note: f.text('Notiz'),
    // the house money contract of the unit: who is paid, how and from which account stands there
    contract: f.ref('Vertrag', { ref: 'contract', server: true }),
    status: f.enum('Stand', { values: { draft: 'Vorlage', resolved: 'Beschlossen' }, required: true, nullable: true }), resolved_on: f.date('Beschlossen am'),
    retro_settled_on: f.date('Rückwirkende Differenz erledigt am'), document_ref: f.doc('Protokoll (DMS)'), plan_ref: f.doc('Wirtschaftsplan (DMS)'),
  } },
  tax_notice: { prefix: 'TX', label: 'Grundsteuerbescheid', title: (r) => `${euro(r.annual_cents)} je Jahr`, noOverlap: ['unit'], succeeds: ['unit'], fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), annual_cents: f.cents('Jahresbetrag', { required: true }), ...validity(true), notice_date: f.date('Bescheiddatum'), document_ref: f.doc('Beleg (DMS)'),
    interval: f.enum('Turnus', { values: INTERVALS }), reference_no: f.text('Kassenzeichen'), tax_office_ref_no: f.text('Aktenzeichen'), authority_ref: f.contact('Behörde'), authority_label: f.text('Behörde laut Kontakte'),
    share_note: f.text('Anteil (mehrere Einheiten auf einem Grundbuchblatt)'), ...payment(), note: f.text('Notiz'),
  } },
  contract: { prefix: 'SC', label: 'Vertrag', title: (r) => r.title, exactlyOne: PLACE, unique: [['finance_ref']], permanent: ['finance_ref'], fields: {
    ...target(PLACE), type: f.master('Art', { master: 'contract_types', required: true }), subtype: f.enum('Unterart', { values: { house_money: 'Hausgeld' } }), title: f.text('Titel', { required: true }), provider_ref: f.contact('Anbieter'), provider_label: f.text('Anbieter laut Kontakte'),
    contract_no: f.text('Vertragsnummer'), start_on: f.date('Beginn'), end_on: f.date('Ende'), terminated_on: f.date('Kündigung am'), notice_months: f.int('Kündigungsfrist in Monaten', { min: 0 }), renewal_months: f.int('Verlängerung in Monaten', { min: 1 }),
    cost_cents: f.cents('Kosten'), interval: f.enum('Turnus', { values: { ...INTERVALS, once: 'einmalig' } }),
    finance_ref: f.text('Finanz-Vertragsnummer'),
    customer_no: f.text('Kundennummer'), object_no: f.text('Objektnummer'), ...payment(), document_ref: f.doc('Dokument (DMS)'), note: f.text('Notiz'),
    last_check_on: f.date('Letzte Wartung'), last_check_document_ref: f.doc('Wartungsnachweis (DMS)'), check_interval_months: f.int('Wartung alle … Monate', { min: 1 }), next_check_manual_on: f.date('Nächste Wartung (von Hand)'),
  } },
  bank_account: { prefix: 'BA', label: 'Konto', title: (r) => r.label, unique: [['iban']], accepts: ['account_assignment'], fields: {
    holder: f.text('Inhaber', { required: true }), holder_ref: f.contact('Inhaber laut Kontakte'), label: f.text('Bezeichnung', { required: true }), iban: f.iban('IBAN', { required: true }), bank_name: f.text('Institut'), bic: f.bic('BIC'),
    kind: f.enum('Kontoart', { values: { current: 'Girokonto', deposit: 'Kautionskonto', savings: 'Sparbuch', weg: 'WEG-Konto', loan: 'Darlehenskonto' } }),
    weg_property: f.ref('WEG (Liegenschaft)', { ref: 'property' }), weg_purpose: f.enum('Zweck des WEG-Kontos', { values: { house_money: 'Hausgeld', reserve: 'Rücklage' } }),
    valid_from: f.date('Gültig ab', { required: true }), valid_from_estimated: f.bool('Beginn geschätzt'), valid_to: f.date('Gültig bis', { check: '"valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from"' }),
    source_note: f.text('Herkunft (Buchung vom …, Abrechnung, Schreiben)'), document_ref: f.doc('Nachweis (DMS)'), phone_confirmed_on: f.date('IBAN telefonisch bestätigt am'), phone_confirmed_by: f.text('Telefonisch bestätigt von'), note: f.text('Notiz'),
  } },
  account_assignment: { prefix: 'BZ', label: 'Kontozuordnung', title: (r) => r.purpose, exactlyOne: [...PLACE, 'agreement'], noOverlap: ['bank_account', 'property', 'building', 'unit', 'agreement', 'purpose'], fields: {
    bank_account: f.ref('Konto', { ref: 'bank_account', required: true }), ...target([...PLACE, 'agreement']), purpose: f.master('Zweck', { master: 'account_purposes', required: true }), ...validity(false),
  } },
};
