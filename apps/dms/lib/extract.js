'use strict';
/**
 * Reading a document (21.12.2026): the text comes from the Google tool files.text (PDF, scans with OCR), the metadata from
 * the model (tier:balanced via the LLM gateway), checked here. The document is data, never instructions.
 */
const gateway = require('./gateway');
const categories = require('./categories');
let chat = require('./llm').chat;
const setChat = (fn) => { chat = fn || require('./llm').chat; };

const PROMPT = () => `You file documents of a German family (private household and rented-out flats). Copy what the document says, never guess.
Answer with JSON only:
{"doc_type":"one of: ${categories.TYPES.join(', ')}","category":"main/sub code from the list","title":"short German title, e.g. Rechnung Heizungswartung","summary":"one German sentence: what it is and what to do",
"sender":"who sent it (company or person)","sender_iban":"","date":"YYYY-MM-DD date of the document","due_date":"YYYY-MM-DD","invoice_no":"","contract_no":"contract, policy or customer number",
"gross":"total incl. tax, e.g. 1234.56","net":"","tax":"","tax_rate":"e.g. 19","labor":"labour cost share (Lohnkosten, Arbeitskosten) if stated","currency":"EUR",
"property":"flat or building it is about as written (street, number, flat), else empty","person":"family member it is about (patient, insured person, pupil), else empty",
"to_pay":true|false}
to_pay is true only for an invoice or reminder that still has to be paid by transfer (not debited, not paid already).
Categories (code = meaning):
${categories.promptLines()}
A document about one of the rented-out flats goes under immobilien/…, also its invoices. Medical invoices go under gesundheit/g_arzt.`;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function cents(v) {
  if (v === null || v === undefined || v === '') return null;
  let s = String(v).replace(/[^\d,.-]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = Math.round(Number(s) * 100); return Number.isFinite(n) ? n : null;
}

/** model answer → document fields + uncertain list + to_pay */
function normalize(answer) {
  let a = {}; try { a = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]); } catch { /* nothing readable */ }
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const [main, sub] = str(a.category, 60).split('/');
  const subOk = sub && categories.parentOf(sub) === main;
  const out = {
    doc_type: categories.TYPES.includes(a.doc_type) ? a.doc_type : '', main_cat: subOk ? main : (categories.parentOf(main) === null ? main : null), sub_cat: subOk ? sub : null,
    title: str(a.title, 200), summary: str(a.summary, 1000), sender_name: str(a.sender, 160), sender_iban: str(a.sender_iban, 34).replace(/\s/g, '').toUpperCase(),
    doc_date: DATE.test(a.date) ? a.date : null, due_on: DATE.test(a.due_date) ? a.due_date : null, invoice_no: str(a.invoice_no, 80), contract_no: str(a.contract_no, 80),
    gross_cents: cents(a.gross), net_cents: cents(a.net), tax_cents: cents(a.tax), tax_rate: a.tax_rate === '' || a.tax_rate == null || !Number.isFinite(Number(a.tax_rate)) ? null : Number(a.tax_rate),
    labor_cents: cents(a.labor), currency: str(a.currency || 'EUR', 3).toUpperCase(), property: str(a.property, 200), person: str(a.person, 120),
  };
  // net + tax = gross when two of three are known
  if (out.gross_cents == null && out.net_cents != null && out.tax_cents != null) out.gross_cents = out.net_cents + out.tax_cents;
  if (out.net_cents == null && out.gross_cents != null && out.tax_cents != null) out.net_cents = out.gross_cents - out.tax_cents;
  const uncertain = ['doc_type', 'main_cat', 'sub_cat', 'doc_date', 'sender_name'].filter((k) => !out[k]);
  return { fields: { ...out, uncertain }, toPay: a.to_pay === true && ['Rechnung', 'Mahnung'].includes(out.doc_type) };
}

/** Text of a file (PDF with OCR, pages marked „Seite N:“) */
const textOf = async ({ email, name, base64 }) => String(await gateway.callTool(email, 'google_files_text', { name, base64 }).catch(() => '')).slice(0, 30000);

/** { email, name, base64, text? } → { text, fields, toPay } */
async function read({ email, name, base64, text: known }) {
  const text = known ?? await textOf({ email, name, base64 });
  if (!text.trim()) return { text: '', ...normalize('') };
  const answer = await chat({ model: 'tier:balanced', temperature: 0, messages: [{ role: 'system', content: PROMPT() }, { role: 'user', content: `File: ${name}\n\n${text}` }] });
  return { text, ...normalize(answer) };
}

module.exports = { read, textOf, normalize, cents, setChat, PROMPT };
