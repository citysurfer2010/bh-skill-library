'use strict';
/**
 * Template engine for titles and file names (docs/METADATA.md): text with placeholders in braces, e.g.
 *   {Dokumentart} {Rechnungsnummer|Vertragsnummer} – {Bezug|Betreff|Absender}      {Datum:JJMMTT}_{Absender:60}_{Dokumentart}
 * {A|B|"text"}  the first one that has a value (a quoted text is a value of its own) · {Name:60}  at most 60 characters · {Datum:JJJJ-MM-TT}  a format
 * `A || B`      variants: the first variant with a result wins (e.g. `{Betreff} || {Dokumentart} {Rechnungsnummer}`)
 * An empty placeholder drops out together with the separator in front of it (and a closing bracket behind it): no „ – “ at the end, no empty brackets,
 * no doubled blanks. Words of the template itself stay. An unknown placeholder is an error when the template is saved.
 */
const fields = require('./template-fields');

const MAX_TEMPLATE = 300;
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const SEP = /^[^\p{L}\p{N}]*$/u;
const FORBIDDEN = /[\\/:*?"<>|]/g;
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** Drive-safe: no forbidden characters or control characters, blanks and underscores in a row become one */
const safe = (s) => String(s).replace(CONTROL, ' ').replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').replace(/_{2,}/g, '_').trim();

function parseAlt(raw) {
  const s = raw.trim(); const lit = /^"([^"]*)"$/.exec(s);
  if (lit) return { literal: lit[1] };
  const i = s.indexOf(':'); const name = (i < 0 ? s : s.slice(0, i)).trim(); const fmt = i < 0 ? '' : s.slice(i + 1).trim();
  if (!fields.known(name)) throw fail(`Unbekannter Platzhalter {${name}}`);
  const probe = fields.value(name, {}, fmt);
  if (probe === null) throw fail(`Platzhalter {${name}}: Format „${fmt}“ nicht möglich`);
  return { name, fmt };
}

const cache = new Map(); // parsed templates: few and small, a run over many documents parses each once
/** template → variants → tokens: a string (text of the template) or { alts: [{ name, fmt } | { literal }] } */
function parse(tpl) {
  const src = String(tpl ?? '');
  if (cache.has(src)) return cache.get(src);
  if (src.length > MAX_TEMPLATE) throw fail(`Vorlage zu lang (höchstens ${MAX_TEMPLATE} Zeichen)`);
  const parsed = src.split('||').map((variant) => {
    const tokens = []; let last = 0;
    for (const m of variant.matchAll(/\{([^{}]*)\}/g)) {
      tokens.push(variant.slice(last, m.index), { alts: m[1].split('|').map(parseAlt) }); last = m.index + m[0].length;
    }
    const rest = variant.slice(last);
    if (/[{}]/.test(variant.replace(/\{[^{}]*\}/g, ''))) throw fail('Klammern { } stimmen nicht');
    tokens.push(rest); return tokens;
  });
  if (cache.size > 500) cache.clear();
  cache.set(src, parsed); return parsed;
}
const validate = (tpl) => { parse(tpl); return String(tpl ?? ''); };

const cut = (v, n) => [...v].slice(0, n).join('');
const EDGE = /[\s\-–_.,:;/]+/;

function valueOf(ph, doc, file) {
  for (const a of ph.alts) {
    let v = a.literal !== undefined ? a.literal : String(fields.value(a.name, doc, a.fmt) ?? '');
    if (file) v = safe(v);
    if (a.name && /^\d+$/.test(a.fmt)) v = cut(v, Number(a.fmt));
    if (v.trim()) return v.trim();
  }
  return '';
}

/** Segments: the template's own text (v = false, may be trimmed) and values (v = true, never touched except trimmed) */
function renderVariant(tokens, doc, file) {
  const parts = []; // { text } kept as it is · { value, prefix, suffix } dropped when empty
  let pending = ''; let prev = null;
  tokens.forEach((tok) => {
    if (typeof tok !== 'string') { prev = { value: valueOf(tok, doc, file), prefix: pending, suffix: '' }; pending = ''; parts.push(prev); return; }
    const closers = /^[)\]»”]*/.exec(tok)[0]; const rest = tok.slice(closers.length);
    if (closers) { if (prev) prev.suffix += closers; else parts.push({ text: closers }); }
    if (SEP.test(rest)) { pending += rest; return; }
    const to = rest.length - [...rest].reverse().join('').search(/[\p{L}\p{N}]/u); // end of the last word or digit
    parts.push({ text: rest.slice(0, to) }); pending += rest.slice(to); prev = null;
  });
  if (pending) { if (prev) prev.suffix += pending; else parts.push({ text: pending }); }
  const segs = parts.flatMap((p) => (p.text !== undefined ? [{ s: p.text, v: false }] : p.value ? [{ s: p.prefix, v: false }, { s: p.value, v: true }, { s: p.suffix, v: false }] : []))
    .map((g) => (g.v ? g : { s: g.s.replace(/\(\s*\)|\[\s*\]/g, '').replace(/\s+/g, ' '), v: false }));
  for (let i = 1; i < segs.length; i += 1) if (!segs[i].v && /\s$/.test(segs[i - 1].s)) segs[i].s = segs[i].s.replace(/^\s+/, ''); // no doubled blank at a joint
  const edge = (list, side) => { // only the template's own separators are cut at the ends, never a value
    while (list.length && !list[side === 'start' ? 0 : list.length - 1].v) {
      const g = list[side === 'start' ? 0 : list.length - 1]; g.s = g.s.replace(new RegExp(side === 'start' ? `^${EDGE.source}` : `${EDGE.source}$`), '');
      if (g.s) break; list.splice(side === 'start' ? 0 : list.length - 1, 1);
    }
  };
  edge(segs, 'start'); edge(segs, 'end');
  return segs.map((g) => g.s).join('');
}

/** The text a template makes of a document; file = Drive-safe (no stem longer than 150, never empty, no extension) */
function render(tpl, doc, { file = false } = {}) {
  let out = '';
  for (const v of parse(tpl)) { out = renderVariant(v, doc, file); if (out) break; }
  if (!file) return cut(out, 200);
  return cut(safe(out), 150).trim() || 'Dokument';
}

module.exports = { render, validate, safe, parse, MAX_TEMPLATE };
