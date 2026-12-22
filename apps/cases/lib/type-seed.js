'use strict';
/** The start types. Inserted once when missing; later changes in the settings stay. No real cases here. */
const PHASES = ['open', 'in_progress', 'waiting', 'done'];
/** "key|Label|phase" */
const status = (s) => { const [key, label, phase] = s.split('|'); return { key, label, phase }; };
/** "key|Label|kind" */
const field = (s) => { const [key, label, kind = 'text'] = s.split('|'); return { key, label, kind }; };
const BASE = ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'];

const money = (key, label) => ({ key, label, kind: 'money' });
const utility = {
  key: 'utility_statement', label: 'Nebenkostenabrechnung', icon: 'receipt', topic_label: 'Abrechnungsjahr',
  fields: [
    field('period_from|Nutzungszeitraum von|date'), field('period_to|Nutzungszeitraum bis|date'), field('tenant|Mieter|contact'),
    money('heating_cost', 'Heizkosten'), money('operating_cost', 'Sonstige Betriebskosten'), money('property_tax', 'Grundsteuer'),
    money('co2_landlord', 'CO2-Anteil Vermieter'), money('other_cost', 'Weitere Kosten'), money('prepayments', 'Vorauszahlungen'),
    // cents; "-" is subtracted, "!" must be filled before there is a result
    { key: 'result', label: 'Ergebnis', kind: 'sum', terms: ['heating_cost', 'operating_cost', 'property_tax', 'other_cost', '-co2_landlord', '-prepayments!'], positive: 'Forderung', negative: 'Guthaben' },
    { key: 'send_method', label: 'Versandart', kind: 'choice', options: ['Post', 'E-Mail'] },
    field('sent_on|Versendet am|date'), field('received_on|Zugang nachgewiesen am|date'), field('paid_on|Bezahlt am|date'), field('note|Bemerkung'),
  ],
  statuses: [
    status('docs_missing|Unterlagen fehlen|waiting'), status('docs_complete|Unterlagen vollständig|open'), status('preparing|In Erstellung|in_progress'),
    status('approval|Zur Freigabe|waiting'), { ...status('approved|Freigegeben|in_progress'), after: ['approval'] },
    { ...status('sent|Versendet|waiting'), after: ['approved', 'payment_open'], requires: ['send_method', 'sent_on'] },
    { ...status('payment_open|Zahlung offen|waiting'), after: ['sent'], requires: ['send_method', 'sent_on'] },
    // closing before it went out is possible, but only with a reason
    { ...status('done|Abgeschlossen|done'), confirm_unless: ['sent', 'payment_open'] },
  ],
  documents: ['Hausgeldabrechnung', 'Heizkostenabrechnung', 'Grundsteuerbescheid', 'Mietvertrag', 'Vorauszahlungen geprüft'],
  documents_status: 'docs_complete',
  // § 556 Abs. 3 BGB for a calendar year: the tenant must have it by 31.12. of the following year
  due_rule: { years: 1, day: '12-31', remind_days: 60, met_by: 'received_on' },
};

const TYPES = [
  { key: 'property_admin', label: 'Hausverwaltung', icon: 'building', fields: ['meeting_date|Versammlung am|date', 'contact_person|Ansprechperson'] },
  // one main case per year, below it one "utility_statement" per tenancy
  { key: 'utility_statement_year', label: 'Nebenkostenabrechnungen (Jahr)', icon: 'receipt', topic_label: 'Abrechnungsjahr', fields: [],
    title_template: 'Nebenkostenabrechnungen {topic}', child_type: 'utility_statement', due_rule: { years: 1, day: '12-31', remind_days: 60 } },
  utility,
  { key: 'damage', label: 'Schaden/Reparatur', icon: 'tool', fields: ['damage_date|Schadensdatum|date', 'insurer|Versicherung', 'claim_no|Schadennummer'],
    statuses: ['open|Gemeldet|open', 'commissioned|Handwerker beauftragt|in_progress', 'in_progress|In Arbeit|in_progress', 'waiting_insurer|Wartet auf Versicherung|waiting', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'],
    checklist: ['Schaden dokumentieren', 'Versicherung melden', 'Handwerker beauftragen', 'Rechnung prüfen'] },
  { key: 'rental', label: 'Vermietung/Mieterwechsel', icon: 'key', fields: ['tenant|Mieter', 'move_out|Auszug am|date', 'move_in|Einzug am|date'],
    checklist: ['Kündigung bestätigen', 'Wohnung inserieren', 'Mietvertrag erstellen', 'Übergabe mit Protokoll', 'Kaution abrechnen'] },
  { key: 'document_request', label: 'Unterlagen besorgen', icon: 'file', fields: ['source|Bei wem', 'requested_on|Angefragt am|date'],
    statuses: ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'waiting|Angefragt|waiting', 'done|Liegt vor|done'] },
  { key: 'tax', label: 'Steuer', icon: 'percent', topic_label: 'Steuerjahr', fields: ['tax_office|Finanzamt', 'file_no|Aktenzeichen', 'notice_date|Bescheid vom|date'] },
  { key: 'payment', label: 'Zahlung/Forderung', icon: 'euro', fields: ['amount|Betrag|money', 'counterparty|Gegenseite'] },
  { key: 'contract', label: 'Vertrag', icon: 'file', fields: ['partner|Vertragspartner', 'notice_until|Kündigen bis|date'] },
  { key: 'family', label: 'Familie', icon: 'users', fields: ['person|Wen betrifft es'] },
  { key: 'tech', label: 'Technik/Entwicklung', icon: 'code', fields: ['app|App oder System'] },
  { key: 'other', label: 'Allgemein', icon: 'folder', fields: [] },
];

function seed(conn) {
  const add = conn.prepare('INSERT OR IGNORE INTO case_types (key, label, icon, sort, topic_label, fields, statuses, checklist, child_type, title_template, documents, documents_status, due_rule) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const fieldOf = (f) => (typeof f === 'string' ? field(f) : f);
  const statusList = (list) => list.map((s) => (typeof s === 'string' ? status(s) : s));
  TYPES.forEach((t, i) => add.run(t.key, t.label, t.icon, (i + 1) * 10, t.topic_label || '', JSON.stringify(t.fields.map(fieldOf)), JSON.stringify(statusList(t.statuses || BASE)),
    JSON.stringify(t.checklist || []), t.child_type || '', t.title_template || '', JSON.stringify(t.documents || []), t.documents_status || '', JSON.stringify(t.due_rule || null)));
}

module.exports = { seed, PHASES };
