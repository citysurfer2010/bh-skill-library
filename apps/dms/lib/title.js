'use strict';
/**
 * The title of a document (21.12.2026, docs/METADATA.md): „<Dokumentart> [<Nummer>] – <Bezug>“.
 * Invoices: the service as the document names it (subject), without the type in front. The model delivers only the
 * building blocks (doc_type, subject, invoice_no, period), the title is composed here, so it looks the same everywhere.
 *   Nummer  invoice number, else contract number, else the year of the period (billing and plan years)
 *   Bezug   the first reference (flat, building, contract, contact), else the subject, else the sender
 */
const docTypes = require('./doc-types');

const ORDER = ['unit', 'building', 'contract', 'contact'];
const yearOf = (d) => String((d.period_to || d.period_from || '').slice(0, 4) || d.tax_year || '');

/** doc: a document row with `links` ([{ kind, label }]) */
function title(doc) {
  const type = docTypes.get(doc.main_cat, doc.doc_type);
  const subject = String(doc.subject || '').trim();
  if (type && docTypes.isInvoice(type.code) && subject) return subject.slice(0, 200);
  const number = String(doc.invoice_no || doc.contract_no || (type?.period_kind === 'year' ? yearOf(doc) : '') || '').trim();
  const link = ORDER.map((k) => (doc.links || []).find((l) => l.kind === k && l.label)).find(Boolean);
  const ref = link?.label || subject || String(doc.sender_name || '').trim();
  const head = [type?.label || 'Dokument', number].filter(Boolean).join(' ');
  return (ref ? `${head} – ${ref}` : head).slice(0, 200);
}

module.exports = { title };
