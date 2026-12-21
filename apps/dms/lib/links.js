'use strict';
/**
 * References of a document (21.12.2026, docs/METADATA.md): table document_links, several per document, only fixed ids.
 *   unit      unit_key of the finance app (flat)          building  Drive folder id of the property folder (when no flat is known)
 *   contract  V-number (finance)                          contact   C-number (contacts)
 *   payment   payment id (finance)                        tax_year  year (JJJJ)
 * ref is never empty: where only a name is known, no link is made, the document gets an entry in `uncertain`.
 */
const { getDb } = require('./db');

const KINDS = { unit: 'Wohnung', building: 'Gebäude', contract: 'Vertrag', contact: 'Kontakt', payment: 'Zahlung', tax_year: 'Steuerjahr' };
const SHAPE = { contract: /^V\d{6}$/, contact: /^C\d{6}$/, payment: /^\d{1,12}$/, tax_year: /^\d{4}$/ };
const fail = (message) => Object.assign(new Error(message), { status: 400 });

function check(kind, ref) {
  if (!KINDS[kind]) throw fail('Unbekannte Art des Bezugs');
  const r = String(ref ?? '').trim().slice(0, 120);
  if (!r) throw fail('Bezug ohne Kennung');
  if (SHAPE[kind] && !SHAPE[kind].test(r)) throw fail(`${KINDS[kind]}: Format der Kennung stimmt nicht`);
  if (kind === 'tax_year' && !(Number(r) >= 1990 && Number(r) <= 2100)) throw fail('Steuerjahr zwischen 1990 und 2100');
  return r;
}

const list = (documentId) => getDb().prepare('SELECT kind, ref, label FROM document_links WHERE document_id = ? ORDER BY id').all(documentId).map((l) => ({ ...l }));
function add(documentId, { kind, ref, label = '' }) {
  const r = check(kind, ref);
  getDb().prepare('INSERT INTO document_links (document_id, kind, ref, label) VALUES (?, ?, ?, ?) ON CONFLICT(document_id, kind, ref) DO UPDATE SET label = CASE WHEN excluded.label <> \'\' THEN excluded.label ELSE label END')
    .run(documentId, kind, r, String(label || '').trim().slice(0, 200));
  return list(documentId);
}
const remove = (documentId, kind, ref) => Number(getDb().prepare('DELETE FROM document_links WHERE document_id = ? AND kind = ? AND ref = ?').run(documentId, String(kind), String(ref)).changes);
/** Tax year column and link stay one: the link of the year replaces the former one. */
function setTaxYear(documentId, year) {
  getDb().prepare("DELETE FROM document_links WHERE document_id = ? AND kind = 'tax_year'").run(documentId);
  if (year) add(documentId, { kind: 'tax_year', ref: String(year) });
}
/** "unit:U-27" → { kind, ref } (the ref may contain colons) */
function parse(spec) {
  const s = String(spec || ''); const i = s.indexOf(':');
  if (i < 1) return null;
  const kind = s.slice(0, i); const ref = s.slice(i + 1);
  return KINDS[kind] && ref ? { kind, ref } : null;
}

module.exports = { KINDS, list, add, remove, setTaxYear, parse, check };
