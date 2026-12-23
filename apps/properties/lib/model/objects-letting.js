'use strict';
/** Objects of letting and billing: agreement with units, parties and terms; cost statement → items → utility statement → lines. */
const { f, validity, target } = require('./fields');
const { MASTERS, COST_TYPES, ALLOCATION_KEYS } = require('./masters');
const { euro, date } = require('../format');

const masterLabel = (table, key) => MASTERS[table].find((m) => m[0] === key)?.[1] || key;
const ARRANGEMENTS = { prepayment: 'Vorauszahlung mit Abrechnung', flat_rate: 'Pauschale', inclusive: 'Inklusivmiete' };
const period = (r) => `${date(r.period_from)} bis ${date(r.period_to)}`;

module.exports = {
  agreement: { prefix: 'RA', label: 'Mietverhältnis', title: (r) => `Mietverhältnis ab ${date(r.start_on)}`, fields: {
    start_on: f.date('Beginn', { required: true }), end_on: f.date('Ende'), terminated_on: f.date('Kündigung eingegangen am'),
    terminated_by: f.enum('Gekündigt von', { values: { tenant: 'Mieter', landlord: 'Vermieter' } }), draft: f.bool('Entwurf'),
    // only prepayments are settled, operating and heating costs each on their own
    utility_arrangement: f.enum('Betriebskosten', { values: ARRANGEMENTS, required: true }),
    heating_arrangement: f.enum('Heizkosten', { values: ARRANGEMENTS, required: true, nullable: true }),
    operating_costs_clause: f.enum('Umlageklausel im Vertrag', { values: { yes: 'Ja', no: 'Nein' } }), operating_costs_clause_text: f.text('Wortlaut der Umlageklausel'),
    rent_adjustment: f.enum('Mietanpassung', { values: { none: 'keine', stepped: 'Staffel', index: 'Index' }, fallback: 'none' }),
    household_size: f.int('Personen im Haushalt', { min: 1 }),
    no_deposit: f.bool('Keine Kaution vereinbart'),
    // giving back the flat is not the end of the contract (§ 548 BGB counts from here)
    handed_over_on: f.date('Übergeben am'), returned_on: f.date('Zurückgegeben am'),
    signed_on: f.date('Unterschrieben am'), notice_excluded_until: f.date('Kündigungsausschluss bis'), keys_count: f.int('Anzahl Schlüssel', { min: 0 }), keys_returned: f.int('Schlüssel zurückgegeben', { min: 0 }),
    // taken from the contract, never guessed; 0,00 € is something else than not entered
    minor_repair_clause: f.enum('Kleinreparaturklausel', { values: { yes: 'Ja', no: 'Nein', unchecked: 'Nicht geprüft' } }),
    minor_repair_cents: f.cents('Kleinreparaturen: Grenze je Reparatur (brutto)'), minor_repair_year_pct: f.real('Kleinreparaturen im Jahr, % der Jahreskaltmiete', { min: 0, max: 100 }),
    minor_repair_year_cents: f.cents('Kleinreparaturen: Höchstbetrag im Jahr'), minor_repair_year_basis: f.enum('Kleinreparaturen: Bezugsjahr', { values: { calendar_year: 'Kalenderjahr', tenancy_year: 'Mietjahr' } }),
    minor_repair_wording: f.text('Wortlaut der Kleinreparaturklausel'), minor_repair_document_ref: f.doc('Fundstelle der Klausel (DMS)'), minor_repair_page: f.int('Fundstelle: Seite', { min: 1 }),
    special_terms: f.text('Besondere Vereinbarungen'), document_ref: f.doc('Vertrag (DMS)'),
    delivery: f.enum('Versand der Abrechnung', { values: { post: 'Post', email: 'E-Mail' } }), forwarding_address: f.text('Nachsendeanschrift'), note: f.text('Notiz'),
  } },
  agreement_unit: { prefix: 'AU', label: 'Einheit im Mietverhältnis', title: (r) => masterLabel('roles', r.role), partOf: 'agreement', fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), unit: f.ref('Einheit', { ref: 'unit', required: true }), role: f.master('Rolle', { master: 'roles', scope: 'occupancy', required: true }), ...validity(false),
  } },
  agreement_party: { prefix: 'AP', label: 'Vertragspartei', title: (r) => r.contact_label || r.contact_ref, partOf: 'agreement', noOverlap: ['agreement', 'contact_ref'], fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), role: f.master('Rolle', { master: 'roles', scope: 'agreement', required: true }),
    contact_ref: f.contact('Kontakt', { required: true }), contact_label: f.text('Name laut Kontakte'), ...validity(false),
  } },
  term: { prefix: 'RT', label: 'Vertragsposition', title: (r) => `${masterLabel('term_types', r.kind)} ${euro(r.amount_cents)}`, partOf: 'agreement', noOverlap: ['agreement', 'kind', 'unit'], succeeds: ['agreement', 'kind', 'unit'], fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), kind: f.master('Art', { master: 'term_types', required: true }), unit: f.ref('Einheit (z. B. Stellplatz)', { ref: 'unit' }), amount_cents: f.cents('Betrag monatlich', { required: true }), ...validity(true),
    reason: f.enum('Grund', { values: { initial: 'Vertragsbeginn', step: 'Staffel', index: 'Index', agreement: 'Vereinbarung', comparable: 'Vergleichsmiete', modernization: 'Modernisierung', after_statement: 'Anpassung nach Abrechnung' } }),
    note: f.text('Notiz'), document_ref: f.doc('Beleg (DMS)'),
  } },
  cost_exclusion: { prefix: 'KX', label: 'Ausschluss einer Kostenart', title: (r) => COST_TYPES.find((c) => c[0] === r.cost_type)?.[1] || r.cost_type, partOf: 'agreement', unique: [['agreement', 'cost_type']], fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), cost_type: f.master('Kostenart', { master: 'cost_types', required: true }), reason: f.text('Grund', { required: true }),
  } },
  cost_statement: { prefix: 'CS', label: 'Hausgeldabrechnung', title: period, unique: [['unit', 'period_from', 'period_to', 'source']], fields: {
    unit: f.ref('Einheit', { ref: 'unit', required: true }), period_from: f.date('Zeitraum von', { required: true }), period_to: f.date('Zeitraum bis', { required: true }),
    source: f.enum('Quelle', { values: { weg: 'Hausgeldabrechnung der WEG', meter: 'Messdienst', own: 'Eigene Belege' }, required: true }), statement_date: f.date('Datum der Abrechnung'), document_ref: f.doc('Beleg (DMS)'),
    status: f.enum('Status', { values: { open: 'Offen', partial: 'Teilweise', complete: 'Vollständig' }, required: true }), house_money_due_cents: f.cents('Hausgeld-Soll'), resolved_on: f.date('Beschlossen am'),
    paper_sum_cents: f.cents('Summe laut Beleg', { signed: true }), paper_note: f.text('Offen nach dem Einlesen'),
    // positive = the owner pays; what is paid or asked for is the balance, not the peak
    peak_cents: f.cents('Abrechnungsspitze', { signed: true }), paid_difference_cents: f.cents('Zahlungsdifferenz gezahlt gegen Soll (positiv = Rückstand)', { signed: true }), balance_cents: f.cents('Saldo der Hausgeldabrechnung', { signed: true }), note: f.text('Notiz'),
  } },
  cost_item: { prefix: 'CI', label: 'Kostenposten', title: (r) => euro(r.amount_cents), partOf: 'cost_statement', fields: {
    cost_statement: f.ref('Hausgeldabrechnung', { ref: 'cost_statement', required: true }), cost_type: f.master('Kostenart', { master: 'cost_types', required: true }), title: f.text('Bezeichnung laut Abrechnung'),
    amount_cents: f.cents('Betrag', { required: true, signed: true }), allocatable: f.bool('Umlagefähig', { auto: 'laut Kostenart' }), allocation_key: f.enum('Verteilerschlüssel', { values: ALLOCATION_KEYS }),
    total_cents: f.cents('Gesamtkosten der Anlage', { signed: true }), key_share: f.real('Anteil am Schlüssel', { min: 0 }), key_total: f.real('Schlüssel gesamt', { min: 0 }),
    co2_landlord_cents: f.cents('CO2-Anteil Vermieter'), co2_deducted: f.bool('Betrag ist bereits ohne CO2-Anteil'),
    heating_part_cents: f.cents('Davon Heizung (bei Sammelposten)', { signed: true }), document_ref: f.doc('Beleg (DMS)'), note: f.text('Notiz'),
    // as read from the paper, whatever a person has made of the line since
    paper_title: f.text('Bezeichnung im Beleg'), paper_cents: f.cents('Betrag im Beleg', { signed: true }),
  } },
  utility_statement: { prefix: 'NK', label: 'Nebenkostenabrechnung', title: period, unique: [['agreement', 'period_from', 'period_to', 'revision', 'repairs_only'], ['corrects']], readonly: true, fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), period_from: f.date('Zeitraum von', { required: true }), period_to: f.date('Zeitraum bis', { required: true }),
    paid_override_cents: f.cents('Tatsächlich gezahlt'), heating_override_cents: f.cents('Heizkosten laut Ablesung'),
    hot_water_override_cents: f.cents('Warmwasser laut Ablesung'), cold_water_override_cents: f.cents('Kaltwasser laut Ablesung'),
    status: f.enum('Status', { values: { draft: 'Entwurf', released: 'Freigegeben' }, required: true }), result_cents: f.cents('Ergebnis', { signed: true }),
    revision: f.int('Fassung', { required: true }), corrects: f.ref('Korrigiert', { ref: 'utility_statement' }),
    heating_method: f.enum('Heizkosten im Teiljahr', { values: { reading: 'Zwischenablesung', degree_days: 'Gradtage', days: 'Tage' } }),
    heating_override_co2_deducted: f.bool('Ablesewert ist bereits ohne CO2-Anteil'), tenant_names: f.text('Mieter'), address: f.text('Anschrift'), cancel_reason: f.text('Storniert, weil'),
    heating_source: f.enum('Heizkosten aus', { values: { weg: 'Hausgeldabrechnung der WEG', meter: 'Messdienst', own: 'Eigene Belege' } }),
    missing_costs_reason: f.text('Ohne fehlende Posten freigegeben, weil'),
    co2_checked: f.bool('CO2-Anteil geprüft'), repairs_only: f.bool('Nur Reparaturkosten', { required: true, sqlDefault: 0 }),
    sent_on: f.date('Versendet am'), sent_via: f.enum('Versandweg', { values: { email: 'E-Mail', post: 'Post', handover: 'Übergabe' } }), received_on: f.date('Zugegangen am'),
    delivery_document_ref: f.doc('Beleg zu Versand und Zugang (DMS)'), delivery_note: f.text('Hinweise zu Versand und Zugang'), dispatch_ref: f.text('Sendung in BH Versand'),
  } },
  utility_line: { prefix: 'NL', label: 'Position', title: (r) => r.label, partOf: 'utility_statement', readonly: true, fields: {
    utility_statement: f.ref('Nebenkostenabrechnung', { ref: 'utility_statement', required: true }), position: f.int('Reihenfolge', { required: true }), kind: f.text('Art', { required: true }),
    label: f.text('Bezeichnung', { required: true }), base_cents: f.cents('Ausgangsbetrag', { signed: true }), numerator: f.int('Tage'), denominator: f.int('von'), amount_cents: f.cents('Betrag', { required: true, signed: true }), way: f.text('Rechenweg'),
    total_cents: f.cents('Gesamtkosten der Anlage', { signed: true }), allocation_key: f.enum('Verteilerschlüssel', { values: ALLOCATION_KEYS }), key_share: f.real('Anteil am Schlüssel'), key_total: f.real('Schlüssel gesamt'),
    cost_ref: f.text('Kostenzeile in BH Vorgänge'), document_ref: f.doc('Rechnung (DMS)'),
  } },
  // the costs live in BH Vorgänge; here only the decision, with what it was taken on
  repair_decision: { prefix: 'RD', label: 'Reparaturentscheidung', title: (r) => r.description || r.cost_ref, partOf: 'agreement', unique: [['agreement', 'cost_ref']], readonly: true, fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), unit: f.ref('Einheit', { ref: 'unit', required: true, loose: true }), cost_ref: f.text('Kostenzeile in BH Vorgänge', { required: true }), case_ref: f.text('Vorgang'),
    decision: f.enum('Entscheidung', { values: { accepted: 'Übernommen', rejected: 'Abgelehnt' }, required: true }), reason: f.text('Grund'),
    rating: f.enum('Einstufung', { values: { clear: 'Klar abrechenbar', risk: 'Mit Risiko', not_proposed: 'Nicht vorgeschlagen' }, required: true }), hint: f.text('Hinweis bei der Entscheidung'),
    clause_note: f.text('Klausel und Jahresgrenze bei der Entscheidung (intern)'),
    description: f.text('Beschreibung'), done_on: f.date('Ausgeführt am'), amount_cents: f.cents('Betrag', { required: true }), document_ref: f.doc('Rechnung (DMS)'),
  } },
  link: { prefix: 'LK', label: 'Verweis', title: (r) => r.label || r.ref, exactlyOne: ['property', 'building', 'unit', 'agreement'], unique: [['property', 'kind', 'ref'], ['building', 'kind', 'ref'], ['unit', 'kind', 'ref'], ['agreement', 'kind', 'ref']], fields: {
    ...target(['property', 'building', 'unit', 'agreement']), kind: f.enum('Art', { values: { document: 'Dokument', case: 'Vorgang', drive_file: 'Drive-Datei oder Ordner', url: 'Link' }, required: true }), ref: f.text('Kennung oder Adresse', { required: true }), label: f.text('Bezeichnung'),
  } },
};
