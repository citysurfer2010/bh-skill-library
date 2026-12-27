'use strict';
/**
 * Several documents in one PDF (21.12.2026). Separate ones (a scanned stack, two invoices) are cut apart; a package (an owners'
 * meeting invitation with Hausgeldabrechnung, Wirtschaftsplan …) stays whole and its important statements are filed additionally. With page markers
 * („Seite N:“ from files.text) the model says which pages belong together; the PDF is cut with pdf-lib, every part becomes
 * its own document. Enclosures, terms and continuation pages stay with their document. When in doubt: one document.
 */
const pdfWork = require('./pdf-work');
const headlines = require('./headlines');
const { DOUBT } = require('./review-gate');
let chat = require('./llm').chat;
const setChat = (fn) => { chat = fn || require('./llm').chat; };

const PROMPT = `The text below is one PDF file with page markers "Seite N:". Decide which of three cases it is. Answer JSON only.
1. One document (also with cover letter, enclosures, terms, continuation pages): {"kind":"one"}
2. Several SEPARATE documents that only ended up in one file (two invoices from different senders, a stack of scanned receipts,
   a letter plus an unrelated invoice): {"kind":"separate","documents":[{"pages":"1-2","what":"short German description"}, …]} covering every page in order.
3. A PACKAGE that belongs together but carries important documents of its own, above all an invitation to an owners' meeting
   (Einladung zur Eigentümerversammlung) with statements and plans, or a minutes (Protokoll) with attachments:
   {"kind":"package","what":"short German description of the whole","extracts":[{"pages":"5-8","what":"Hausgeldabrechnung 2025"}, …]}
   with only the important statements and plans (not the agenda, not proxy forms, not cover letters). The whole file is kept as it is; the extracts are filed additionally.
ALWAYS a document of its own when it is in a file together with anything else: Hausgeldabrechnung (Einzelabrechnung), Heizkostenabrechnung,
Protokoll of an owners' meeting (also inside a package), Wirtschaftsplan, Betriebskostenabrechnung, Grundsteuerbescheid.
- Statements of different years or different flats are different documents. Gesamt- and Einzelabrechnung of the same WEG and year stay together.
- A Hausgeldabrechnung with a Heizkostenabrechnung as its annex stays whole, the Heizkostenabrechnung is an extract in addition. An extract may lie
  inside another one; separate documents may carry such inner extracts too: {"kind":"separate","documents":[…],"extracts":[…]}.
A mere mention in an agenda, a list or running text is no document. If unsure and none of these headlines is clearly there, answer {"kind":"one"}.`;

/** "Seite N:" blocks → [{ page, text }] */
function pagesOf(text) {
  const out = []; const re = /^Seite (\d+):\n/gm; let m; const marks = [];
  while ((m = re.exec(text))) marks.push({ page: Number(m[1]), from: m.index + m[0].length, at: m.index });
  marks.forEach((k, i) => out.push({ page: k.page, text: text.slice(k.from, i + 1 < marks.length ? marks[i + 1].at : undefined).trim() }));
  return out;
}

const LIMIT = 30_000;
/** What the model sees: the whole text, or when it is too long the beginning of every page (cut evenly, never the last pages off) */
function outline(text, pages) {
  if (text.length <= LIMIT) return text;
  const each = Math.floor(LIMIT / pages.length) - 20;
  return pages.map((p) => `Seite ${p.page}:\n${p.text.slice(0, each)}`).join('\n\n');
}

const range = (d, n) => {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(String(d?.pages || '')); if (!m) return null;
  const from = Number(m[1]); const to = Number(m[2] || m[1]);
  return from >= 1 && to >= from && to <= n ? [from, to, String(d.what || '').slice(0, 120)] : null;
};

const inside = (a, b) => a[0] >= b[0] && a[1] <= b[1] && (a[0] !== b[0] || a[1] !== b[1]);
/** Extracts lie apart; only a Heizkostenabrechnung may lie inside another one (the annex of a Hausgeldabrechnung), nothing crosses or repeats */
const annex = (a, b) => inside(a, b) && /heiz/i.test(a[2]);
const nested = (list) => list.every((a, i) => list.every((b, j) => i === j || a[1] < b[0] || b[1] < a[0] || annex(a, b) || annex(b, a)));

/** Model answer → { mode: 'separate', parts } | { mode: 'package', what, parts } | null, every range checked against pages 1..n. */
function ranges(answer, n) {
  let a; try { a = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]); } catch { return null; }
  const extra = (Array.isArray(a?.extracts) ? a.extracts : []).map((d) => range(d, n));
  if (extra.some((r) => !r) || !nested(extra)) return null;
  extra.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  if (a?.kind === 'separate') {
    const docs = Array.isArray(a.documents) ? a.documents : [];
    if (docs.length < 2) return null;
    const out = []; let next = 1;
    for (const d of docs) { const r = range(d, n); if (!r || r[0] !== next) return null; out.push(r); next = r[1] + 1; }
    return next === n + 1 && extra.every((e) => out.some((r) => inside(e, r))) ? { mode: 'separate', parts: [...out, ...extra] } : null;
  }
  if (a?.kind !== 'package' || !extra.length || extra.some((r) => r[0] === 1 && r[1] === n)) return null;
  return { mode: 'package', what: String(a.what || '').slice(0, 160), parts: extra };
}

const partsOf = (pages, from, to) => pages.filter((p) => p.page >= from && p.page <= to).map((p) => `Seite ${p.page - from + 1}:\n${p.text}`).join('\n\n');
const doubtOf = (list) => (list.length ? `${DOUBT} ${list.map((h) => `${h.label} (Seite ${h.page})`).join(', ')}, bitte prüfen` : '');

/**
 * → null (one document) | { mode, what, parts: [{ from, to, what, text, doubt }], doubt } ; mode null = one document, but see doubt.
 * pageCount = pages of the PDF (OCR may have read fewer). Headlines the answer does not split off are asked about once more (headlines.js).
 */
async function plan(text, pageCount) {
  const pages = pagesOf(text);
  if (pages.length < 2 || pages.some((p, i) => p.page !== i + 1)) return null;
  const ask = async (note) => {
    try { return ranges(await chat({ model: 'tier:balanced', temperature: 0, messages: [{ role: 'system', content: PROMPT + note }, { role: 'user', content: outline(text, pages) }] }), pages.length); } catch (e) { if (e.aiUnavailable) throw e; return null; }
  };
  const missed = (r) => headlines.uncovered(pages, r?.parts || []);
  let r = await ask('');
  if (missed(r).length) {
    const again = await ask(`\nCheck again: ${missed(r).map((h) => `page ${h.page} carries the headline "${h.label}"`).join(', ')}. Each of these is a document of its own unless it is only mentioned there.`);
    if (again && (!r || missed(again).length < missed(r).length)) r = again;
  }
  const extra = headlines.annex(pages, r?.parts || [], r?.mode);
  if (extra) r = r ? { ...r, parts: [...r.parts, extra] } : { mode: 'package', what: 'Hausgeldabrechnung', parts: [extra] };
  const left = missed(r);
  if (!r) return left.length ? { mode: null, parts: [], doubt: doubtOf(left) } : null;
  if (r.mode === 'separate' && pageCount > pages.length) for (const p of r.parts) if (p[1] === pages.length) p[1] = pageCount; // pages nobody read stay with the last document
  return { mode: r.mode, what: r.what || '', doubt: r.mode === 'package' ? doubtOf(left) : '',
    parts: r.parts.map(([from, to, what]) => ({ from, to, what, text: partsOf(pages, from, to), doubt: r.mode === 'separate' ? doubtOf(left.filter((h) => h.page >= from && h.page <= to)) : '' })) };
}

/** A stored plan (split-store.js) with the text of its ranges again */
const withText = (text, saved) => ({ ...saved, parts: saved.parts.map((p) => ({ ...p, text: partsOf(pagesOf(text), p.from, p.to) })) });

/** 0 when pdf-lib cannot read it; a file that would hang it throws (pdf-work.js) */
const pageCount = (pdf) => pdfWork.count(pdf).catch((e) => { if (e.broken) throw e; return 0; });

/** PDF bytes → one PDF per part */
const cut = (pdf, parts) => pdfWork.cut(pdf, parts);

const pagesText = (p) => (p.from === p.to ? `${p.from}` : `${p.from}-${p.to}`);
const partName = (name, i, n, p) => `${String(name).replace(/\.pdf$/i, '')} (Teil ${i + 1} von ${n}, Seite ${pagesText(p)}).pdf`;
const extractName = (name, p) => `${String(name).replace(/\.pdf$/i, '')} (Auszug Seite ${pagesText(p)}).pdf`;

module.exports = { withText, doubtOf, plan, cut, pageCount, pagesOf, ranges, partName, extractName, pagesText, setChat };
