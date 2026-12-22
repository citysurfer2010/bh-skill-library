'use strict';
/**
 * Templates as Google Docs: {{Name}} stands for a value. A template is never written to; a copy is filled in one go.
 * Nothing is made while a value is missing, so no letter leaves with an open placeholder.
 */
const TOKEN = /\{\{\s*([\p{L}\d_ .-]{1,60}?)\s*\}\}/gu;

/** Every text of the Doc, paragraph by paragraph: body, tables, header, footer, footnotes, all tabs. */
function* paragraphs(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const x of node) yield* paragraphs(x); return; }
  if (node.paragraph) { yield (node.paragraph.elements || []).map((e) => e.textRun?.content || '').join(''); return; }
  for (const key of ['tabs', 'childTabs', 'documentTab', 'body', 'content', 'table', 'tableRows', 'tableCells']) if (node[key]) yield* paragraphs(node[key]);
  for (const key of ['headers', 'footers', 'footnotes']) if (node[key]) yield* paragraphs(Object.values(node[key]));
}

/** → Map of the placeholder as written → its name */
function tokensOf(doc) {
  const out = new Map();
  for (const text of paragraphs(doc)) for (const m of text.matchAll(TOKEN)) out.set(m[0], m[1]);
  return out;
}
const fieldsOf = (doc) => [...new Set(tokensOf(doc).values())];

/** → { requests, missing, unused } */
function plan(doc, values) {
  const tokens = tokensOf(doc); const names = new Set(tokens.values());
  const has = (n) => Object.hasOwn(values, n) && values[n] !== null && values[n] !== undefined;
  const missing = [...names].filter((n) => !has(n));
  const requests = [...tokens].filter(([, n]) => has(n)).map(([written, n]) => ({ replaceAllText: { containsText: { text: written, matchCase: true }, replaceText: String(values[n]) } }));
  return { requests, missing, unused: Object.keys(values).filter((n) => !names.has(n)) };
}

module.exports = { fieldsOf, plan };
