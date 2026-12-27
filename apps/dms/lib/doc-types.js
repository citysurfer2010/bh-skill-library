'use strict';
/**
 * Document types per main category (21.12.2026, docs/METADATA.md): data in the table doc_types, seeded from SEED.
 * The code is English, the label German. A document's doc_type is a code from this table and only valid together with its main category.
 *   keep_years   retention in years (null = unlimited); period_kind says what it is counted from:
 *                year = end of the calendar year of the period/tax year/document, term = end of the contract (period_to), none = document date
 *   confidential preset for the document's `confidential` flag
 *   period_kind  none | year (billing/plan/tax year) | range (from to) | term (contract term)
 */
// [category, code, label, keep_years, confidential_default, period_kind]
const SEED = [
  ['immobilien', 'purchase_contract', 'Kaufvertrag', null, 0, 'none'], ['immobilien', 'land_register', 'Grundbuchauszug', null, 0, 'none'],
  ['immobilien', 'declaration_of_division', 'Teilungserklärung', null, 0, 'none'], ['immobilien', 'energy_certificate', 'Energieausweis', null, 0, 'none'], ['immobilien', 'rental_agreement', 'Mietvertrag', 3, 0, 'term'],
  ['immobilien', 'rental_amendment', 'Nachtrag', 3, 0, 'term'], ['immobilien', 'rent_adjustment', 'Mietanpassung', 10, 0, 'none'],
  ['immobilien', 'termination', 'Kündigung', 10, 0, 'none'], ['immobilien', 'handover_protocol', 'Übergabeprotokoll', 10, 0, 'none'],
  ['immobilien', 'meeting_invitation', 'Einladung Eigentümerversammlung', 10, 0, 'none'], ['immobilien', 'meeting_minutes', 'Protokoll Eigentümerversammlung', null, 0, 'none'],
  ['immobilien', 'hoa_statement', 'Hausgeldabrechnung', 10, 0, 'year'], ['immobilien', 'business_plan', 'Wirtschaftsplan', 10, 0, 'year'],
  ['immobilien', 'operating_costs', 'Betriebskostenabrechnung', 10, 0, 'year'], ['immobilien', 'heating_costs', 'Heizkostenabrechnung', 10, 0, 'year'], ['immobilien', 'property_tax_notice', 'Grundsteuerbescheid', 10, 0, 'year'],
  ['immobilien', 'invoice', 'Rechnung', 10, 0, 'none'], ['immobilien', 'reminder', 'Mahnung', 10, 0, 'none'], ['immobilien', 'quote', 'Angebot', 10, 0, 'none'], ['immobilien', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
  ['gesundheit', 'doctor_invoice', 'Arztrechnung', 10, 1, 'none'], ['gesundheit', 'prescription', 'Rezept', 10, 1, 'none'], ['gesundheit', 'medical_report', 'Befund', null, 1, 'none'],
  ['gesundheit', 'beihilfe_notice', 'Erstattungsbescheid Beihilfe', 10, 1, 'none'], ['gesundheit', 'insurer_refund', 'Erstattung PKV', 10, 1, 'none'], ['gesundheit', 'correspondence', 'Schriftverkehr', null, 1, 'none'],
  ['steuern', 'tax_return', 'Steuererklärung', 10, 1, 'year'], ['steuern', 'tax_assessment', 'Steuerbescheid', 10, 1, 'year'], ['steuern', 'wage_tax_certificate', 'Lohnsteuerbescheinigung', 10, 1, 'year'],
  ['steuern', 'donation_receipt', 'Spendenbescheinigung', 10, 1, 'year'], ['steuern', 'correspondence', 'Schriftverkehr', 10, 1, 'none'],
  ['versicherung', 'policy', 'Police', 3, 0, 'term'], ['versicherung', 'premium_invoice', 'Beitragsrechnung', 10, 0, 'year'], ['versicherung', 'amendment', 'Nachtrag', 3, 0, 'term'],
  ['versicherung', 'termination', 'Kündigung', 3, 0, 'none'], ['versicherung', 'claim_report', 'Schadensmeldung', null, 0, 'none'], ['versicherung', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
  ['fahrzeug', 'purchase_contract', 'Kaufvertrag', null, 0, 'none'], ['fahrzeug', 'lease_contract', 'Leasingvertrag', 3, 0, 'term'], ['fahrzeug', 'registration', 'Zulassung', null, 0, 'none'],
  ['fahrzeug', 'vehicle_tax_notice', 'Kfz-Steuerbescheid', 10, 0, 'year'], ['fahrzeug', 'invoice', 'Rechnung', 10, 0, 'none'], ['fahrzeug', 'reminder', 'Mahnung', 10, 0, 'none'], ['fahrzeug', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
  ['familie', 'id_document', 'Ausweis', null, 1, 'none'], ['familie', 'certificate', 'Urkunde', null, 1, 'none'], ['familie', 'school_report', 'Zeugnis', null, 1, 'none'],
  ['familie', 'school', 'Schule/Kita', null, 0, 'none'], ['familie', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
  ['finanzen', 'bank_statement', 'Kontoauszug', 10, 0, 'range'], ['finanzen', 'loan_agreement', 'Darlehensvertrag', 3, 0, 'term'], ['finanzen', 'depot_statement', 'Depotauszug', 10, 0, 'range'],
  ['finanzen', 'contract', 'Vertrag', 3, 0, 'term'], ['finanzen', 'payslip', 'Gehaltsabrechnung', 10, 1, 'none'], ['finanzen', 'invoice', 'Rechnung', 10, 0, 'none'], ['finanzen', 'reminder', 'Mahnung', 10, 0, 'none'], ['finanzen', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
  ['sonstiges_main', 'invoice', 'Rechnung', 10, 0, 'none'], ['sonstiges_main', 'reminder', 'Mahnung', 10, 0, 'none'], ['sonstiges_main', 'contract', 'Vertrag', 3, 0, 'term'], ['sonstiges_main', 'correspondence', 'Schriftverkehr', null, 0, 'none'],
];
/** Invoice types: the title is the service. */
const INVOICE = new Set(['invoice', 'doctor_invoice', 'premium_invoice']);
const isInvoice = (code) => INVOICE.has(code);
/** Types that can be something to pay (finance is asked): invoices and reminders. */
const isPayable = (code) => INVOICE.has(code) || code === 'reminder';
const db = () => require('./db').getDb();

function seed(conn) {
  // label, retention, preset and period kind follow the code; a type added by hand in the database stays
  const ins = conn.prepare('INSERT INTO doc_types (category, code, label, keep_years, confidential_default, period_kind, sort) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(category, code) DO UPDATE SET label = excluded.label, keep_years = excluded.keep_years, confidential_default = excluded.confidential_default, period_kind = excluded.period_kind, sort = excluded.sort');
  SEED.forEach((r, i) => ins.run(...r, i));
}

const get = (category, code) => db().prepare('SELECT * FROM doc_types WHERE category = ? AND code = ?').get(String(category || ''), String(code || '')) || null;
const valid = (category, code) => !!get(category, code);
const labelOf = (category, code) => get(category, code)?.label || '';
const forCategory = (category) => db().prepare('SELECT code, label, keep_years, confidential_default, period_kind FROM doc_types WHERE category = ? ORDER BY sort, label').all(category);
const all = () => db().prepare('SELECT category, code, label, keep_years, confidential_default, period_kind FROM doc_types ORDER BY sort, label').all();

const addYears = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
/** Date until a document must be kept (JJJJ-MM-TT), null = unlimited or not yet known (contract without an end). */
function keepUntil(doc) {
  const t = get(doc.main_cat, doc.doc_type);
  if (!t || t.keep_years == null) return null;
  if (t.period_kind === 'term') return doc.period_to ? addYears(doc.period_to, t.keep_years) : null;
  const base = doc.period_to || (doc.tax_year ? `${doc.tax_year}-12-31` : '') || doc.doc_date || String(doc.received_at || '').slice(0, 10);
  return base ? `${Number(base.slice(0, 4)) + t.keep_years}-12-31` : null; // retention runs to the end of the calendar year
}

/** Lines for the model: "immobilien/hoa_statement = Immobilien: Hausgeldabrechnung" */
const promptLines = () => { const main = Object.fromEntries(db().prepare('SELECT code, label FROM categories WHERE parent IS NULL').all().map((c) => [c.code, c.label])); return all().filter((t) => main[t.category]).map((t) => `${t.category}/${t.code} = ${main[t.category]}: ${t.label}`).join('\n'); };

module.exports = { SEED, seed, get, valid, labelOf, forCategory, all, keepUntil, isInvoice, isPayable, promptLines };
