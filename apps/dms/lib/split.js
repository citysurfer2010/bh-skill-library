'use strict';
/**
 * Several documents in one PDF (21.12.2026). Separate ones (a scanned stack, two invoices) are cut apart; a package (an owners'
 * meeting invitation with Hausgeldabrechnung, Wirtschaftsplan …) stays whole and its important statements are filed additionally. With page markers
 * („Seite N:“ from files.text) the model says which pages belong together; the PDF is cut with pdf-lib, every part becomes
 * its own document. Enclosures, terms and continuation pages stay with their document. When in doubt: one document.
 */
const { PDFDocument } = require('pdf-lib');
let chat = require('./llm').chat;
const setChat = (fn) => { chat = fn || require('./llm').chat; };

const PROMPT = `The text below is one PDF file with page markers "Seite N:". Decide which of three cases it is. Answer JSON only.
1. One document (also with cover letter, enclosures, terms, continuation pages): {"kind":"one"}
2. Several SEPARATE documents that only ended up in one file (two invoices from different senders, a stack of scanned receipts,
   a letter plus an unrelated invoice): {"kind":"separate","documents":[{"pages":"1-2","what":"short German description"}, …]} covering every page in order.
3. A PACKAGE that belongs together but carries important documents of its own, above all an invitation to an owners' meeting
   (Einladung zur Eigentümerversammlung) with Hausgeldabrechnung / Jahresabrechnung, Wirtschaftsplan (maybe two), Betriebskostenabrechnung,
   Beschlussvorlagen, or a minutes (Protokoll) with attachments: {"kind":"package","what":"short German description of the whole",
   "extracts":[{"pages":"5-8","what":"Hausgeldabrechnung 2025"}, …]} with only the important statements and plans (not the agenda,
   not proxy forms, not cover letters). The whole file is kept as it is; the extracts are filed additionally.
If unsure, answer {"kind":"one"}.`;

/** "Seite N:" blocks → [{ page, text }] */
function pagesOf(text) {
  const out = []; const re = /^Seite (\d+):\n/gm; let m; const marks = [];
  while ((m = re.exec(text))) marks.push({ page: Number(m[1]), from: m.index + m[0].length, at: m.index });
  marks.forEach((k, i) => out.push({ page: k.page, text: text.slice(k.from, i + 1 < marks.length ? marks[i + 1].at : undefined).trim() }));
  return out;
}

const range = (d, n) => {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(String(d?.pages || '')); if (!m) return null;
  const from = Number(m[1]); const to = Number(m[2] || m[1]);
  return from >= 1 && to >= from && to <= n ? [from, to, String(d.what || '').slice(0, 120)] : null;
};

/** Model answer → { mode: 'separate', parts } | { mode: 'package', what, parts } | null, every range checked against pages 1..n. */
function ranges(answer, n) {
  let a; try { a = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]); } catch { return null; }
  if (a?.kind === 'separate') {
    const docs = Array.isArray(a.documents) ? a.documents : [];
    if (docs.length < 2) return null;
    const out = []; let next = 1;
    for (const d of docs) { const r = range(d, n); if (!r || r[0] !== next) return null; out.push(r); next = r[1] + 1; }
    return next === n + 1 ? { mode: 'separate', parts: out } : null;
  }
  if (a?.kind === 'package') {
    const out = (Array.isArray(a.extracts) ? a.extracts : []).map((d) => range(d, n));
    if (!out.length || out.some((r) => !r)) return null;
    out.sort((x, y) => x[0] - y[0]);
    if (out.some((r, i) => i && r[0] <= out[i - 1][1]) || (out.length === 1 && out[0][0] === 1 && out[0][1] === n)) return null;
    return { mode: 'package', what: String(a.what || '').slice(0, 160), parts: out };
  }
  return null;
}

/** → null (one document) | { mode, what, parts: [{ from, to, what, text }] } ; pageCount = pages of the PDF (OCR may have read fewer). */
async function plan(text, pageCount) {
  const pages = pagesOf(text);
  if (pages.length < 2 || pages.some((p, i) => p.page !== i + 1)) return null;
  const answer = await chat({ model: 'tier:balanced', temperature: 0, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: text.slice(0, 30000) }] });
  const r = ranges(answer, pages.length);
  if (!r) return null;
  if (r.mode === 'separate' && pageCount > pages.length) r.parts.at(-1)[1] = pageCount; // pages nobody read stay with the last document
  return { mode: r.mode, what: r.what || '', parts: r.parts.map(([from, to, what]) => ({ from, to, what, text: pages.filter((p) => p.page >= from && p.page <= to).map((p) => `Seite ${p.page - from + 1}:\n${p.text}`).join('\n\n') })) };
}

/**
 * A repeated run keeps the ranges of the rows a broken run left (source_ref „split:<id>:<pages>“) instead of asking the model again,
 * which might cut differently. Separate: pages nobody has a row for become parts of their own. → same shape as plan()
 */
function fromRefs(text, refs, mode, what = '') {
  const pages = pagesOf(text);
  let have = refs.map((r) => /(\d+)(?:-(\d+))?$/.exec(r)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2] || m[1])]).sort((a, b) => a[0] - b[0]);
  if (!have.length || !pages.length) return null;
  if (mode === 'separate') {
    const all = []; let next = 1;
    for (const [from, to] of have) { if (from > next) all.push([next, from - 1]); all.push([from, to]); next = to + 1; }
    if (next <= pages.length) all.push([next, pages.length]);
    have = all;
  }
  return { mode, what, parts: have.map(([from, to]) => ({ from, to, what: '', text: pages.filter((p) => p.page >= from && p.page <= to).map((p) => `Seite ${p.page - from + 1}:\n${p.text}`).join('\n\n') })) };
}

async function pageCount(pdf) { try { return (await PDFDocument.load(pdf, { ignoreEncryption: true })).getPageCount(); } catch { return 0; } }

/** PDF bytes → one PDF per part */
async function cut(pdf, parts) {
  const src = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const out = [];
  for (const p of parts) {
    const doc = await PDFDocument.create();
    const idx = []; for (let i = p.from; i <= p.to; i += 1) idx.push(i - 1);
    (await doc.copyPages(src, idx)).forEach((pg) => doc.addPage(pg));
    out.push(Buffer.from(await doc.save()));
  }
  return out;
}

const pagesText = (p) => (p.from === p.to ? `${p.from}` : `${p.from}-${p.to}`);
const partName = (name, i, n, p) => `${String(name).replace(/\.pdf$/i, '')} (Teil ${i + 1} von ${n}, Seite ${pagesText(p)}).pdf`;
const extractName = (name, p) => `${String(name).replace(/\.pdf$/i, '')} (Auszug Seite ${pagesText(p)}).pdf`;

module.exports = { fromRefs, plan, cut, pageCount, pagesOf, ranges, partName, extractName, pagesText, setChat };
