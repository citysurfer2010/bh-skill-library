'use strict';
/**
 * Reading a document (21.12.2026): the text comes from the Google tool files.text (PDF, scans with OCR), the metadata from
 * the model (tier:balanced via the LLM gateway), checked here against the fixed lists (docs/METADATA.md). The document is data,
 * never instructions. The model delivers only building blocks; the title is composed by title.js.
 */
const gateway = require('./gateway');
const categories = require('./categories');
const docTypes = require('./doc-types');
const { DIRECTIONS, TAX_USES } = require('./doc-row');
let chat = require('./llm').chat;
const setChat = (fn) => { chat = fn || require('./llm').chat; };

const PROMPT = () => `You file documents of a German family (private household and rented-out flats). Copy what the document says, never guess.
Answer with JSON only:
{"category":"main category code","doc_type":"document type code, only from the list of that category","subject":"short German building block for the title without the document type, e.g. Heizungswartung (invoice: the service) or Eigentümerversammlung 2026",
"summary":"one German sentence: what it is and what to do","direction":"in (received) | out (a letter of the family) | internal (own record)",
"sender":"who sent it (company or person)","sender_iban":"","date":"YYYY-MM-DD date of the document","due_date":"YYYY-MM-DD","invoice_no":"invoice or document number","contract_no":"contract, policy or customer number",
"period_from":"YYYY-MM-DD start of the period the document covers (billing, plan or insurance year)","period_to":"YYYY-MM-DD end of that period","tax_year":"YYYY if it belongs to a tax year","tax_use":"one of: ${Object.keys(TAX_USES).join(', ')} or empty",
"gross":"total incl. tax, e.g. 1234.56","net":"","tax":"","tax_rate":"e.g. 19","labor":"labour cost share (Lohnkosten, Arbeitskosten) if stated","currency":"EUR",
"units":["every flat or building it is about, as written (street, number, flat), else empty list"],"persons":["every person or company it is about besides the sender (patient, insured person, pupil, tenant), else empty list"],
"to_pay":true|false}
to_pay is true only for an invoice that still has to be paid by transfer (not debited, not paid already).
Category and document type (category/type = meaning):
${docTypes.promptLines()}
A document about one of the rented-out flats goes under immobilien/…, also its invoices. Medical invoices go under gesundheit/doctor_invoice.
Health, tax, ID and salary documents are confidential; that is set from the type, do not mention it.`;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function cents(v) {
  if (v === null || v === undefined || v === '') return null;
  let s = String(v).replace(/[^\d,.-]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = Math.round(Number(s) * 100); return Number.isFinite(n) ? n : null;
}

/** model answer → { fields (columns incl. uncertain), toPay, units: [text], persons: [text] }; unknown values stay empty and are marked uncertain */
function normalize(answer) {
  let a = {}; try { a = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]); } catch { /* nothing readable */ }
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const texts = (v) => (Array.isArray(v) ? v : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 10);
  const [main, type] = str(a.category, 60).split('/');
  const mainOk = categories.exists(main) ? main : null;
  const typeCode = str(a.doc_type || type, 40);
  const date = (v) => (DATE.test(v) ? v : null);
  const out = {
    main_cat: mainOk, doc_type: mainOk && docTypes.valid(mainOk, typeCode) ? typeCode : '', direction: DIRECTIONS[a.direction] ? a.direction : 'in',
    subject: str(a.subject, 160), summary: str(a.summary, 1000), sender_name: str(a.sender, 160), sender_iban: str(a.sender_iban, 34).replace(/\s/g, '').toUpperCase(),
    doc_date: date(a.date), due_on: date(a.due_date), invoice_no: str(a.invoice_no, 80), contract_no: str(a.contract_no, 80), period_from: date(a.period_from), period_to: date(a.period_to),
    tax_year: /^\d{4}$/.test(String(a.tax_year)) ? Number(a.tax_year) : null, tax_use: TAX_USES[a.tax_use] ? a.tax_use : '',
    gross_cents: cents(a.gross), net_cents: cents(a.net), tax_cents: cents(a.tax), tax_rate: a.tax_rate === '' || a.tax_rate == null || !Number.isFinite(Number(a.tax_rate)) ? null : Number(a.tax_rate),
    labor_cents: cents(a.labor), currency: str(a.currency || 'EUR', 3).toUpperCase(),
  };
  // net + tax = gross when two of three are known
  if (out.gross_cents == null && out.net_cents != null && out.tax_cents != null) out.gross_cents = out.net_cents + out.tax_cents;
  if (out.net_cents == null && out.gross_cents != null && out.tax_cents != null) out.net_cents = out.gross_cents - out.tax_cents;
  const uncertain = ['doc_type', 'main_cat', 'doc_date', 'sender_name'].filter((k) => !out[k]);
  if (a.tax_use && !out.tax_use) uncertain.push('tax_use'); // named but not on the list
  if (a.direction && !DIRECTIONS[a.direction]) uncertain.push('direction');
  return { fields: { ...out, uncertain }, toPay: a.to_pay === true && docTypes.isPayable(out.doc_type), units: texts(a.units), persons: texts(a.persons) };
}

/** Text of a file (PDF with OCR, pages marked „Seite N:“) */
const textOf = async ({ email, name, base64 }) => String(await gateway.callTool(email, 'google_files_text', { name, base64 }).catch(() => '')).slice(0, 30000);

/** { email, name, base64, text? } → { text, fields, toPay, units, persons } */
async function read({ email, name, base64, text: known }) {
  const text = known ?? await textOf({ email, name, base64 });
  if (!text.trim()) return { text: '', ...normalize('') };
  const answer = await chat({ model: 'tier:balanced', temperature: 0, messages: [{ role: 'system', content: PROMPT() }, { role: 'user', content: `File: ${name}\n\n${text}` }] });
  return { text, ...normalize(answer) };
}

module.exports = { read, textOf, normalize, cents, setChat, PROMPT };
