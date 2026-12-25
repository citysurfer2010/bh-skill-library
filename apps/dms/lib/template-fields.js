'use strict';
/**
 * The placeholders of the name templates (docs/METADATA.md, „Bezeichnung und Dateiname“): German names, each reads one building block
 * of a document (a document row with `links` = [{ kind, label }]). A getter gets the format after the colon ({Datum:JJMMTT}) and may return
 * null for „not allowed“ (checked when a template is saved). Empty = the placeholder drops out with its separators (templates.js).
 */
const categories = require('./categories');
const docTypes = require('./doc-types');
const headlines = require('./headlines');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const linkLabel = (d, ...kinds) => { for (const k of kinds) { const l = (d.links || []).find((x) => x.kind === k && x.label); if (l) return l.label; } return ''; };
/** „Straße 3a, WE 27, WE 27“ → each part once in a row (a flat whose building already names it) */
const once = (label) => label.split(', ').filter((p, i, all) => p !== all[i - 1]).join(', ');
const text = (v) => String(v == null ? '' : v).trim();
/** Format tokens of a date: JJJJ year, JJ short year, MM month, TT day; default TT.MM.JJJJ */
const formatDate = (iso, fmt) => { const [y, m, t] = iso.split('-'); return (fmt || 'TT.MM.JJJJ').replace(/JJJJ|JJ|MM|TT/g, (x) => ({ JJJJ: y, JJ: y.slice(2), MM: m, TT: t }[x])); };
const money = (c) => (c == null ? '' : (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** „2025“ for a whole calendar year, else „01.2025–06.2025“; with the format JJJJ the year of the end (period end, else start, else tax year) */
function period(d, fmt) {
  const from = DATE.test(d.period_from || '') ? d.period_from : ''; const to = DATE.test(d.period_to || '') ? d.period_to : '';
  if (fmt === 'JJJJ') return text((to || from).slice(0, 4) || d.tax_year);
  if (from && to && from.slice(0, 4) === to.slice(0, 4) && from.endsWith('-01-01') && to.endsWith('-12-31')) return from.slice(0, 4);
  const mmjjjj = (iso) => formatDate(iso, 'MM.JJJJ');
  if (from && to) return mmjjjj(from) === mmjjjj(to) ? mmjjjj(from) : `${mmjjjj(from)}–${mmjjjj(to)}`;
  if (from || to) return mmjjjj(from || to);
  return text(d.tax_year);
}

// statements, minutes and invitations of a property: numbers on them are those of the administrator or metering service, no part of the title
const OBJECT_PAPERS = new Set(['hoa_statement', 'heating_costs', 'operating_costs', 'business_plan', 'meeting_minutes', 'meeting_invitation']);
const isObjectPaper = (d) => d.main_cat === 'immobilien' && OBJECT_PAPERS.has(d.doc_type);
const OBJECT_NUMBERS = /\bWE\s*\d+\s*-\s*ET\s*:\s*[^\s,;]*|\b\d{3,}(\.\d{2,})+\b|\b\d{3,}\/\d+\b|\b\d{5,}\b|(?<![.\d])\b\d{2} \d{2}\b(?![.\d])/gi;
const withoutNumbers = (d, v) => (isObjectPaper(d) ? text(v).replace(OBJECT_NUMBERS, ' ').replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '') : v);

// the single sheets about the reserve would be called like the statement or plan they follow
const RESERVE = { hoa_statement: ['statement', 'Abrechnung Rücklage'], business_plan: ['plan', 'Plan Rücklage'] };
const typeName = (d) => { const r = d.main_cat === 'immobilien' && RESERVE[d.doc_type]; return r && headlines.reserveSheet(d.text_excerpt || '') === r[0] ? r[1] : docTypes.labelOf(d.main_cat, d.doc_type); };

const plain = (get) => (d, fmt) => (fmt ? null : text(get(d)));
const limited = (get) => (d, fmt) => { if (!fmt) return text(get(d)); return /^[1-9]\d{0,2}$/.test(fmt) ? text(get(d)) : null; }; // a number as format = maximum length (cut in templates.js)

// name -> [description, example (made up), getter]
const FIELDS = {
  Dokumentart: ['Dokumentart', 'Rechnung', limited(typeName)],
  Kategorie: ['Hauptkategorie', 'Immobilien', limited((d) => categories.labelOf(d.main_cat))],
  Absender: ['Name des Absenders', 'Muster Heizung GmbH', limited((d) => d.sender_name)],
  Betreff: ['Leistung / Thema', 'Heizungswartung', limited((d) => withoutNumbers(d, d.subject))],
  Art: ['Dokumentart mit Rechnungsnummer, ohne beides die Bezeichnung', 'Rechnung R-77', limited((d) => [typeName(d), d.invoice_no].filter(Boolean).join(' ') || d.title)],
  Rechnungsnummer: ['Rechnungsnummer', 'R-77', limited((d) => (isObjectPaper(d) ? '' : d.invoice_no))],
  Vertragsnummer: ['Vertrags- / Kundennummer', 'KV 4711', limited((d) => (isObjectPaper(d) ? '' : d.contract_no))],
  Datum: ['Dokumentdatum, sonst Eingang (Format z. B. JJMMTT, JJJJ-MM-TT, MM/JJJJ)', '03.11.2026', (d, fmt) => { if (fmt && !/^(JJJJ|JJ|MM|TT|[-./ _])+$/.test(fmt)) return null; const iso = text(d.doc_date || String(d.received_at || '').slice(0, 10)); return DATE.test(iso) ? formatDate(iso, fmt) : ''; }],
  Zeitraum: ['Zeitraum (2025 oder 01.2025–06.2025; {Zeitraum:JJJJ} = Jahr)', '2025', (d, fmt) => (fmt && fmt !== 'JJJJ' ? null : period(d, fmt))],
  Steuerjahr: ['Steuerjahr', '2025', plain((d) => d.tax_year)],
  Bezug: ['Wohnung, sonst Gebäude (erster Bezug)', 'Musterstraße 3a WE 27', limited((d) => once(linkLabel(d, 'unit', 'building')))],
  Vertrag: ['Vertrag (erster Vertragsbezug)', 'Krankenversicherung', limited((d) => linkLabel(d, 'contract'))],
  Person: ['Kontakt (erster Kontaktbezug)', 'Erika Mustermann', limited((d) => withoutNumbers(d, linkLabel(d, 'contact')))],
  Betrag: ['Bruttobetrag, deutsch formatiert', '1.234,56', plain((d) => money(d.gross_cents))],
  Nummer: ['D-Nummer des Dokuments', 'D000012', plain((d) => d.number)],
};

/** [{ name, help, example }] for the chips of the page */
const list = () => Object.entries(FIELDS).map(([name, [help, example]]) => ({ name, help, example }));
/** value of a placeholder for a document; null = format not allowed, undefined name = unknown */
const value = (name, d, fmt) => (FIELDS[name] ? FIELDS[name][2](d, fmt || '') : undefined);
const known = (name) => Object.prototype.hasOwnProperty.call(FIELDS, name);

module.exports = { list, value, known, formatDate };
