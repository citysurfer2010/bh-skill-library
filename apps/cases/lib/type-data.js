'use strict';
/** The start types as data. No real cases here. "key|Label|phase" for statuses, "key|Label|kind" for fields. */
const status = (s) => { const [key, label, phase] = s.split('|'); return { key, label, phase }; };
const field = (s) => { const [key, label, kind = 'text'] = s.split('|'); return { key, label, kind }; };
const BASE = ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'];
const choice = (key, label, options) => ({ key, label, kind: 'choice', options });
const money = (key, label) => ({ key, label, kind: 'money' });
const company = (key, label) => ({ key, label, kind: 'contact', create: 'company' });
const HOME = 'Wohnung & Haus'; const TENANT = 'Mieter'; const MONEY = 'Geld'; const MISC = 'Sonstiges';
const subtypes = (...labels) => labels.map((l) => ({ key: slug(l), label: l }));
/** A key from a label: ascii, starts with a letter. */
function slug(label) {
  const s = String(label).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  return /^[a-z]/.test(s) ? s : `s_${s}`;
}

const utility = {
  key: 'utility_statement', label: 'Nebenkostenabrechnung', icon: 'receipt', group: TENANT, topic_label: 'Abrechnungsjahr',
  fields: [
    'period_from|Nutzungszeitraum von|date', 'period_to|Nutzungszeitraum bis|date', 'tenant|Mieter|contact',
    money('heating_cost', 'Heizkosten'), money('operating_cost', 'Sonstige Betriebskosten'), money('property_tax', 'Grundsteuer'),
    money('co2_landlord', 'CO2-Anteil Vermieter'), money('other_cost', 'Weitere Kosten'), money('prepayments', 'Vorauszahlungen'),
    // cents; "-" is subtracted, "!" must be filled before there is a result
    { key: 'result', label: 'Ergebnis', kind: 'sum', terms: ['heating_cost', 'operating_cost', 'property_tax', 'other_cost', '-co2_landlord', '-prepayments!'], positive: 'Forderung', negative: 'Guthaben' },
    choice('send_method', 'Versandart', ['Post', 'E-Mail']), 'sent_on|Versendet am|date', 'received_on|Zugang nachgewiesen am|date', 'paid_on|Bezahlt am|date', 'note|Bemerkung',
  ],
  statuses: [
    'docs_missing|Unterlagen fehlen|waiting', 'docs_complete|Unterlagen vollständig|open', 'preparing|In Erstellung|in_progress',
    'approval|Zur Freigabe|waiting', { ...status('approved|Freigegeben|in_progress'), after: ['approval'] },
    { ...status('sent|Versendet|waiting'), after: ['approved', 'payment_open'], requires: ['send_method', 'sent_on'] },
    { ...status('payment_open|Zahlung offen|waiting'), after: ['sent'], requires: ['send_method', 'sent_on'] },
    // closing before it went out is possible, but only with a reason
    { ...status('done|Abgeschlossen|done'), confirm_unless: ['sent', 'payment_open'] },
  ],
  documents: ['Hausgeldabrechnung', 'Heizkostenabrechnung', 'Grundsteuerbescheid', 'Mietvertrag', 'Vorauszahlungen geprüft'],
  documents_status: 'docs_complete',
  // § 556 Abs. 3 BGB for a calendar year: the tenant must have it by 31.12. of the following year
  due_rule: { years: 1, day: '12-31', remind_days: 60, met_by: 'received_on' },
  extra: { letter_kind: 'Nebenkostenabrechnung', subject: 'Ihre Nebenkostenabrechnung' },
};

const objection = {
  key: 'utility_objection', label: 'Widerspruch Nebenkosten', icon: 'receipt', group: TENANT, topic_label: 'Abrechnungsjahr',
  fields: [
    'tenant|Mieter|contact', 'received_on|Eingegangen am|date', choice('kind', 'Art', ['Widerspruch', 'Rückfrage', 'Belegeinsicht']), choice('channel', 'Weg', ['E-Mail', 'Brief', 'Telefon']),
    choice('represented_by', 'Vertreten durch', ['Niemand', 'Mieterverein', 'Anwalt']), 'disputed_items|Beanstandete Posten', money('disputed_amount', 'Strittiger Betrag'),
    'objection_until|Einwendungsfrist bis|date', choice('decision', 'Entscheidung', ['Berechtigt', 'Teilweise berechtigt', 'Unberechtigt', 'Vergleich']), 'reason|Begründung',
    money('correction_amount', 'Korrekturbetrag'), 'inspection_offered_on|Belegeinsicht angeboten am|date', 'answered_on|Beantwortet am|date',
  ],
  statuses: [
    'received|Eingegangen|open', 'checking|In Prüfung|in_progress', 'waiting_docs|Wartet auf Unterlagen|waiting', 'approval|Antwort zur Freigabe|waiting',
    { ...status('answered|Beantwortet|waiting'), requires: ['decision', 'answered_on'] }, 'correction|Korrektur nötig|in_progress', { ...status('done|Abgeschlossen|done'), requires: ['decision'] },
  ],
  documents: ['Eingang und Frist prüfen', 'Jeden Posten gegen den Beleg prüfen', 'Vorauszahlungen gegen das Konto prüfen', 'Belege bereitstellen', 'Antwort entwerfen', 'Bei Fehler korrigieren und neu versenden'],
  extra: {
    documents_label: 'Schritte', subject: 'Ihr Widerspruch zur Nebenkostenabrechnung',
    // only below a statement, one open per statement, and it stays open when the statement is closed
    parent: { type: 'utility_statement', required: true, inherit: ['tenant'], one_open: true, independent: true },
    priority_when: { field: 'represented_by', values: ['Mieterverein', 'Anwalt'], priority: 'high' },
    notices: [
      { kind: 'add_months', from: 'parent.received_on', months: 12, field: 'objection_until', label: 'Einwendungsfrist (Zugang der Abrechnung + 12 Monate)' },
      { kind: 'late', field: 'received_on', limit: 'objection_until', text: 'Der Widerspruch ist nach der Einwendungsfrist eingegangen (verspätet).' },
    ],
    followups: [{ type: 'payment', label: 'Zahlung anlegen' }],
  },
};

const TYPES = [
  { key: 'property_admin', label: 'Hausverwaltung', icon: 'building', group: HOME, fields: ['meeting_date|Versammlung am|date', 'contact_person|Ansprechperson'] },
  // one main case per year, below it one "utility_statement" per tenancy
  { key: 'utility_statement_year', label: 'Nebenkostenabrechnungen (Jahr)', icon: 'receipt', group: TENANT, topic_label: 'Abrechnungsjahr', fields: [],
    title_template: 'Nebenkostenabrechnungen {topic}', child_type: 'utility_statement', due_rule: { years: 1, day: '12-31', remind_days: 60 } },
  utility,
  objection,
  { key: 'damage', label: 'Reparatur/Schaden', icon: 'tool', group: HOME,
    fields: ['damage_date|Schadensdatum|date', 'reported_by|Gemeldet von|contact', choice('location', 'Wo', ['Sondereigentum', 'Gemeinschaftseigentum']),
      choice('work_kind', 'Art der Arbeit', ['Reparatur', 'Austausch oder Neuanschaffung', 'Wartung', 'Schaden durch Mieter']), choice('frequent_use', 'Häufiger Zugriff des Mieters', ['Ja', 'Nein']), company('company', 'Ausführende Firma'),
      'commissioned_on|Beauftragt am|date', 'commissioned_by|Beauftragt durch|contact', 'appointment_on|Termin|date', 'finished_on|Ausgeführt am|date',
      choice('cost_bearer', 'Kostenträger', ['Eigentümer', 'Mieter', 'WEG', 'Versicherung', 'Offen']), money('estimated_cost', 'Geschätzte Kosten'),
      choice('insured', 'Versicherungsfall', ['Ja', 'Nein']), 'insurer|Versicherung', 'claim_no|Schadennummer'],
    statuses: ['open|Gemeldet|open', 'quote|Angebot einholen|open', 'commissioned|Beauftragt|in_progress', 'in_progress|In Arbeit|in_progress', 'waiting_insurer|Wartet auf Versicherung|waiting',
      'waiting|Wartet auf andere|waiting', 'billing|Abrechnung offen|waiting', 'done|Erledigt|done'],
    checklist: ['Schaden dokumentieren', 'Versicherung melden', 'Handwerker beauftragen', 'Rechnung prüfen'],
    subtypes: subtypes('Heizung & Klima', 'Sanitär & Abwasser', 'Wasserschaden & Feuchte', 'Elektro & Kommunikation', 'Fenster', 'Türen & Schlösser', 'Dach & Fassade', 'Boden', 'Maler',
      'Küche & Geräte', 'Aufzug', 'Schlüssel', 'Rauchwarnmelder', 'Garten & Außenanlage', 'Schädlinge', 'Allgemeine Reparatur'),
    extra: { followups: [{ type: 'insurance_claim', label: 'Versicherungsschaden anlegen' }, { type: 'payment', label: 'Zahlung anlegen' }] } },
  { key: 'termination', label: 'Kündigung', icon: 'file', group: TENANT,
    fields: [choice('terminated_by', 'Gekündigt von', ['Mieter', 'Vermieter']), 'tenant|Mieter|contact', 'letter_on|Schreiben vom|date', 'received_on|Eingegangen am|date',
      choice('form', 'Form', ['Brief unterschrieben', 'E-Mail', 'Sonstiges']), 'requested_end|Gewünschtes Ende|date', 'lease_end|Mietende (bestätigt)|date', 'confirmed_on|Bestätigung versendet am|date',
      'handover_on|Übergabetermin|date', 'new_address|Neue Anschrift', 'deposit_account|Kautionskonto'],
    statuses: ['received|Eingegangen|open', 'checking|In Prüfung|in_progress', 'confirmed|Bestätigt|in_progress', 'handover|Übergabe geplant|waiting', 'deposit_open|Kaution offen|waiting', 'done|Abgeschlossen|done'],
    checklist: ['Form und Frist prüfen', 'Eingang bestätigen', 'Übergabetermin', 'Neuvermietung starten', 'Übergabeprotokoll', 'Zählerstände', 'Kaution abrechnen', 'Letzte Nebenkostenabrechnung'],
    extra: { letter_kind: 'Kündigung', subject: 'Kündigung Ihrer Wohnung',
      notices: [
        { kind: 'notice_period', when: { field: 'terminated_by', equals: 'Mieter' }, from: 'received_on', field: 'lease_end' },
        { kind: 'text', when: { field: 'form', equals: 'E-Mail' }, tone: 'warn', text: 'Kündigung braucht Schriftform (§ 568 BGB), unterschriebenen Brief anfordern.' },
        { kind: 'text', when: { field: 'terminated_by', equals: 'Vermieter' }, tone: 'warn', text: 'Kündigung durch den Vermieter: Fristen und Gründe rechtlich prüfen.' },
      ],
      followups: [{ type: 'handover', label: 'Wohnungsübergabe anlegen' }, { type: 'rental', label: 'Vermietung anlegen' }, { type: 'deposit', label: 'Kaution anlegen' }] } },
  { key: 'rental', label: 'Vermietung/Mieterwechsel', icon: 'key', group: TENANT, fields: ['tenant|Mieter', 'move_out|Auszug am|date', 'move_in|Einzug am|date'],
    checklist: ['Kündigung bestätigen', 'Wohnung inserieren', 'Mietvertrag erstellen', 'Übergabe mit Protokoll', 'Kaution abrechnen'] },
  { key: 'handover', label: 'Wohnungsübergabe', icon: 'key', group: HOME,
    fields: [choice('direction', 'Art', ['Einzug', 'Auszug']), 'tenant|Mieter|contact', 'appointment_on|Termin|date', choice('meters_done', 'Zählerstände erledigt', ['Ja', 'Nein']), 'keys|Schlüssel', 'defects|Mängel'] },
  { key: 'insurance_claim', label: 'Versicherungsschaden', icon: 'file', group: HOME,
    fields: [company('insurer', 'Versicherer'), 'claim_no|Schadennummer', 'reported_on|Gemeldet am|date', money('refund', 'Erstattung')] },
  { key: 'meter', label: 'Zähler & Wartung', icon: 'tool', group: HOME, fields: ['kind|Art', 'due_date|Fällig am|date', 'done_on|Erledigt am|date'] },
  { key: 'owners_meeting', label: 'Eigentümerversammlung', icon: 'users', group: HOME,
    fields: ['meeting_date|Datum|date', 'meeting_time|Uhrzeit', 'place|Ort/Link', 'proxy_to|Vollmacht an', 'minutes_on|Protokoll erhalten am|date',
      'resolution|Beschluss zu Hausgeldabrechnung und Wirtschaftsplan', 'challenge_until|Anfechtungsfrist|date'],
    checklist: ['Unterlagen prüfen', 'Vollmacht/Weisung', 'Teilnahme', 'Protokoll ablegen', 'Neues Hausgeld ab … eintragen'],
    extra: { notices: [{ kind: 'add_months', from: 'meeting_date', months: 1, field: 'challenge_until', label: 'Anfechtungsfrist (Versammlung + 1 Monat)' }] } },
  { key: 'complaint', label: 'Beschwerde/Mietminderung', icon: 'users', group: TENANT, fields: ['tenant|Mieter|contact', 'reduction|Mietminderung (Prozent oder Betrag)'] },
  { key: 'arrears', label: 'Zahlungsrückstand', icon: 'euro', group: MONEY,
    fields: ['tenant|Mieter|contact', money('amount', 'Betrag'), 'since|Seit|date', 'reminded_on|Letzte Mahnung am|date', choice('level', 'Mahnstufe', ['1', '2', '3']), 'instalments|Ratenplan'],
    statuses: ['open|Offen|open', 'reminded|Erinnert|in_progress', 'dunned|Gemahnt|in_progress', 'instalments|Ratenzahlung|waiting', 'legal|Rechtliche Schritte|waiting', 'done|Bezahlt|done'] },
  { key: 'deposit', label: 'Kaution', icon: 'euro', group: MONEY,
    fields: ['tenant|Mieter|contact', choice('occasion', 'Anlass', ['Einzahlung', 'Auszahlung', 'Einbehalt']), money('amount', 'Betrag'), 'account|Kautionskonto', 'payable_on|Fällig am|date', 'settled_on|Abgerechnet am|date'],
    extra: { payment: { reason: 'deposit' } } },
  { key: 'payment', label: 'Zahlung/Auszahlung', icon: 'euro', group: MONEY, fields: [],
    statuses: ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'approval|Zur Freigabe|waiting', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'],
    extra: { payment: { approval_status: 'approval', paid_status: 'done' } } },
  { key: 'tax', label: 'Steuer', icon: 'percent', group: MONEY, topic_label: 'Steuerjahr', fields: ['tax_office|Finanzamt', 'file_no|Aktenzeichen', 'notice_date|Bescheid vom|date'] },
  { key: 'contract', label: 'Vertrag', icon: 'file', group: MISC, fields: ['partner|Vertragspartner', 'notice_until|Kündigen bis|date'] },
  { key: 'legal', label: 'Rechtliches', icon: 'file', group: MISC, fields: ['opponent|Gegenseite', 'lawyer|Anwalt|contact', 'file_no|Aktenzeichen', 'deadline|Frist|date'] },
  { key: 'document_request', label: 'Unterlagen besorgen', icon: 'file', group: MISC, fields: ['source|Bei wem', 'requested_on|Angefragt am|date'],
    statuses: ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'waiting|Angefragt|waiting', 'done|Liegt vor|done'] },
  { key: 'family', label: 'Familie', icon: 'users', group: MISC, fields: ['person|Wen betrifft es'] },
  { key: 'tech', label: 'Technik/Entwicklung', icon: 'code', group: MISC, fields: ['app|App oder System'] },
  { key: 'other', label: 'Allgemein', icon: 'folder', group: MISC, fields: [] },
];

const fieldOf = (f) => (typeof f === 'string' ? field(f) : f);
const statusList = (list) => list.map((s) => (typeof s === 'string' ? status(s) : s));
/** The types in the form they are stored in. */
const rows = () => TYPES.map((t, i) => ({
  key: t.key, label: t.label, icon: t.icon, sort: (i + 1) * 10, grp: t.group, topic_label: t.topic_label || '', fields: t.fields.map(fieldOf), statuses: statusList(t.statuses || BASE),
  checklist: t.checklist || [], child_type: t.child_type || '', title_template: t.title_template || '', documents: t.documents || [], documents_status: t.documents_status || '',
  due_rule: t.due_rule || null, subtypes: t.subtypes || [], extra: t.extra || {},
}));

module.exports = { rows, slug, GROUPS: [HOME, TENANT, MONEY, MISC] };
