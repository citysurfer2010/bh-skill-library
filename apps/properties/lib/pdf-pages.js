'use strict';
/**
 * Chosen pages of a foreign PDF, without anything of the other pages: scans and printers often give all pages one list of fonts and
 * images, and links point from page to page. Before copying, each page keeps only what its own content names.
 */
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const { fail } = require('./errors');

const MAX_PAGES = 200;

/** "1, 11-16" → [1, 11, 12, …]; every page between 1 and count */
function parsePages(text, count = 10_000) {
  const wrong = () => fail(`Seiten bitte wie „1, 3-5“ angeben${count < 10_000 ? ` (das Dokument hat ${count} Seiten)` : ''}`);
  const out = [];
  for (const piece of String(text ?? '').split(',')) {
    const m = /^\s*(\d{1,5})\s*(?:[-–]\s*(\d{1,5})\s*)?$/.exec(piece);
    if (!m) throw wrong();
    const from = Number(m[1]); const to = Number(m[2] || m[1]);
    if (from < 1 || to < from || to > count || out.length + to - from >= MAX_PAGES) throw wrong();
    for (let p = from; p <= to; p += 1) out.push(p);
  }
  return out;
}

const N = (name) => PDFName.of(name);
const bytesOf = (stream) => (stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getUnencodedContents());

/** Every name a content stream mentions: a superset of the resources it uses. */
function namesIn(bytes, into) {
  for (const m of Buffer.from(bytes).toString('latin1').matchAll(/\/([^\s/[\]<>(){}%]+)/g)) into.add(m[1].replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  return into;
}

/** A copy of the resources with only the named entries; forms inside are reduced the same way. */
function reduced(context, resources, names, seen) {
  const out = context.obj({});
  if (!(resources instanceof PDFDict)) return out;
  for (const [key, value] of resources.entries()) {
    const dict = context.lookup(value);
    if (!(dict instanceof PDFDict)) { out.set(key, value); continue; } // ProcSet
    const kept = context.obj({});
    for (const [name, entry] of dict.entries()) {
      if (!names.has(name.decodeText())) continue;
      kept.set(name, entry);
      const object = context.lookup(entry);
      if (object?.dict && object.dict.get(N('Subtype')) === N('Form') && !seen.has(object)) {
        seen.add(object);
        const own = context.lookup(object.dict.get(N('Resources'))) || resources;
        object.dict.set(N('Resources'), reduced(context, own, namesIn(bytesOf(object), new Set()), seen));
        for (const extra of ['Metadata', 'PieceInfo', 'StructParents']) object.dict.delete(N(extra));
      }
    }
    out.set(key, kept);
  }
  return out;
}

function clean(doc, page, label) {
  const { context } = doc; const { node } = page;
  const annots = node.Annots();
  if (annots) {
    for (let i = 0; i < annots.size(); i += 1) {
      // links are dropped; anything that shows (notes, form fields, blackening boxes) cannot be dropped without changing what one sees
      if (context.lookup(annots.get(i))?.get?.(N('Subtype')) !== N('Link')) throw fail(`${label}: Die Seite hat Anmerkungen oder Formularfelder. Bitte eine fest ausgedruckte Fassung als eigenes Dokument ablegen.`, 409);
    }
  }
  const contents = node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((c) => context.lookup(c)) : contents ? [contents] : [];
  const names = new Set();
  for (const s of streams) namesIn(bytesOf(s), names);
  node.set(N('Resources'), reduced(context, node.Resources(), names, new Set()));
  for (const extra of ['Annots', 'Metadata', 'PieceInfo', 'Thumb', 'B', 'AA', 'StructParents', 'Tabs', 'Dur', 'Trans']) node.delete(N(extra));
}

/** Appends the pages of `bytes` to `out`. pages: page numbers or "1, 3-5". → number of pages added */
async function append(out, bytes, selection, label) {
  let source;
  try { source = await PDFDocument.load(bytes, { updateMetadata: false }); } catch { throw fail(`${label}: Die PDF-Datei ist nicht lesbar (beschädigt oder mit Kennwort geschützt)`, 409); }
  const count = source.getPageCount();
  const given = String(Array.isArray(selection) ? selection.join(',') : selection ?? '').trim();
  const chosen = parsePages(given || `1-${count}`, count); // nothing chosen: all pages
  try {
    const all = source.getPages();
    for (const p of new Set(chosen)) clean(source, all[p - 1], label);
    for (const page of await out.copyPages(source, chosen.map((p) => p - 1))) out.addPage(page);
  } catch (e) { if (e.status) throw e; throw fail(`${label}: Die Seiten ließen sich nicht übernehmen (${e.message.slice(0, 120)})`, 409); }
  return chosen.length;
}

module.exports = { parsePages, append };
