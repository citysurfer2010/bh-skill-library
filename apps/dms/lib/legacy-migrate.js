'use strict';
/**
 * Once, when a database of the first version starts with the new code (docs/METADATA.md): what the old columns held goes into the new fields,
 * before the old categories are deleted. Guarded by meta('metadata_migrated'); a new database only sets the flag.
 *   sub category → document type (and main category), old free-text type → code, legacy main category → a current one (else sonstiges_main)
 *   property_key/label → building link, contract (V-number) → contract link, payment_id → payment link, creditor (C-number) → sender_contact
 *   free-text property and person → hints on the document
 *   confidential and keep_until from the type, a title that exists stays (title_manual)
 */
const docTypes = require('./doc-types');

// old sub category → [main category, document type]; what has no type of its own becomes correspondence
const SUB = {
  rechnung: ['immobilien', 'invoice'], vertrag: ['immobilien', 'correspondence'], weg: ['immobilien', 'correspondence'], etv_protokoll: ['immobilien', 'meeting_minutes'], hausgeld: ['immobilien', 'hoa_statement'],
  wirtschaftsplan: ['immobilien', 'business_plan'], betriebskosten: ['immobilien', 'operating_costs'], nebenkosten: ['immobilien', 'operating_costs'], mieter: ['immobilien', 'correspondence'], sanierung: ['immobilien', 'correspondence'],
  steuer: ['immobilien', 'correspondence'], grundsteuer: ['immobilien', 'property_tax_notice'], darlehen: ['immobilien', 'correspondence'], kontoauszug: ['immobilien', 'correspondence'], notar: ['immobilien', 'purchase_contract'],
  teilungserklaerung: ['immobilien', 'declaration_of_division'], energieausweis: ['immobilien', 'energy_certificate'], grundbuch: ['immobilien', 'land_register'], grundriss: ['immobilien', 'correspondence'], bewertung: ['immobilien', 'correspondence'],
  bilder: ['immobilien', 'correspondence'], sonstiges: ['immobilien', 'correspondence'],
  g_arzt: ['gesundheit', 'doctor_invoice'], g_rezept: ['gesundheit', 'prescription'], g_bescheid: ['gesundheit', 'beihilfe_notice'], g_befund: ['gesundheit', 'medical_report'],
  v_police: ['versicherung', 'policy'], v_beitrag: ['versicherung', 'premium_invoice'], v_schaden: ['versicherung', 'claim_report'], v_post: ['versicherung', 'correspondence'],
  s_bescheid: ['steuern', 'tax_assessment'], s_erklaerung: ['steuern', 'tax_return'], s_beleg: ['steuern', 'correspondence'],
  f_konto: ['finanzen', 'bank_statement'], f_kredit: ['finanzen', 'loan_agreement'], f_depot: ['finanzen', 'depot_statement'], f_post: ['finanzen', 'correspondence'],
  h_energie: ['sonstiges_main', 'contract'], h_telekom: ['sonstiges_main', 'contract'], h_abo: ['sonstiges_main', 'contract'], h_rechnung: ['sonstiges_main', 'invoice'], h_garantie: ['sonstiges_main', 'correspondence'],
  k_rechnung: ['fahrzeug', 'invoice'], k_papiere: ['fahrzeug', 'registration'], k_versicherung: ['fahrzeug', 'correspondence'],
  fa_schule: ['familie', 'school'], fa_urkunde: ['familie', 'certificate'], fa_post: ['familie', 'correspondence'],
  a_gehalt: ['finanzen', 'payslip'], a_vertrag: ['sonstiges_main', 'contract'], a_bescheinigung: ['sonstiges_main', 'correspondence'], b_bescheid: ['sonstiges_main', 'correspondence'], b_post: ['sonstiges_main', 'correspondence'], x_sonstiges: ['sonstiges_main', 'correspondence'],
};
const MAIN = { haushalt: 'sonstiges_main', arbeit: 'sonstiges_main', behoerden: 'sonstiges_main' };
// the free-text types of the first version
const FREE = { rechnung: 'invoice', mahnung: 'reminder', vertrag: 'contract', police: 'policy', bescheid: 'tax_assessment', kontoauszug: 'bank_statement', brief: 'correspondence', protokoll: 'meeting_minutes', angebot: 'quote', urkunde: 'certificate' };

function run(conn) {
  if (conn.prepare("SELECT 1 FROM meta WHERE key = 'metadata_migrated'").get()) return;
  const cols = new Set(conn.prepare('PRAGMA table_info(documents)').all().map((c) => c.name));
  const has = (c) => cols.has(c);
  const sel = ['id', 'main_cat', 'doc_type', 'title', 'doc_date', 'received_at', 'period_to', 'tax_year'].concat(['sub_cat', 'property_key', 'property_label', 'creditor', 'payment_id', 'contract', 'property', 'person', 'hints'].filter(has));
  const link = conn.prepare("INSERT OR IGNORE INTO document_links (document_id, kind, ref, label) VALUES (?, ?, ?, ?)");
  conn.exec('BEGIN');
  try {
    for (const d of conn.prepare(`SELECT ${sel.join(', ')} FROM documents`).all()) {
      let main = MAIN[d.main_cat] || d.main_cat; let type = '';
      const sub = SUB[d.sub_cat];
      if (sub) [main, type] = sub; else type = FREE[String(d.doc_type || '').toLowerCase()] || (docTypes.valid(main, d.doc_type) ? d.doc_type : '');
      if (type && !docTypes.valid(main, type)) type = docTypes.valid(main, 'correspondence') ? 'correspondence' : '';
      const t = docTypes.get(main, type);
      const next = { main_cat: main || null, doc_type: type, confidential: t?.confidential_default || 0, title_manual: d.title ? 1 : 0 };
      next.keep_until = docTypes.keepUntil({ ...d, ...next });
      // what was only free text has no id to hold on to: it stays visible as a hint
      const hints = [d.property && `Früher als Immobilie erfasst: ${d.property}`, d.person && `Früher als Person erfasst: ${d.person}`].filter(Boolean);
      if (hints.length) next.hints = JSON.stringify([...JSON.parse(d.hints || '[]'), ...hints]);
      if (has('creditor') && /^C\d{6}$/.test(d.creditor || '')) next.sender_contact = d.creditor;
      conn.prepare(`UPDATE documents SET ${Object.keys(next).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(next), d.id);
      if (d.property_key) link.run(d.id, 'building', d.property_key, d.property_label || '');
      if (/^V\d{6}$/.test(d.contract || '')) link.run(d.id, 'contract', d.contract, '');
      if (d.payment_id) link.run(d.id, 'payment', String(d.payment_id), `Zahlung ${d.payment_id}`);
    }
    conn.prepare("INSERT INTO meta (key, value) VALUES ('metadata_migrated', ?)").run(new Date().toISOString());
    conn.exec('COMMIT');
  } catch (e) { conn.exec('ROLLBACK'); throw e; }
}

module.exports = { run, SUB };
