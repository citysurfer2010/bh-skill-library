'use strict';
/**
 * The two letter fonts (Liberation Sans, assets/fonts, SIL OFL) as embedded TrueType with their whole character set and only the used
 * outlines in the file. pdf-lib cannot embed a TrueType font without a further package, so the objects are written here.
 */
const fs = require('fs');
const path = require('path');
const { PDFName, PDFString, PDFHexString, PDFOperator, PDFOperatorNames: Op, PDFNumber } = require('pdf-lib');
const { fail } = require('./errors');

const DIR = path.join(__dirname, '..', 'assets', 'fonts');
const KEPT = ['cvt ', 'fpgm', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'prep'];

function parse(buf) {
  const tables = {};
  for (let i = 0; i < buf.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16; const offset = buf.readUInt32BE(at + 8);
    tables[buf.toString('latin1', at, at + 4)] = buf.subarray(offset, offset + buf.readUInt32BE(at + 12));
  }
  const { head, hhea, maxp, hmtx, cmap, loca } = tables;
  const glyphs = maxp.readUInt16BE(4); const long = head.readInt16BE(50) === 1; const metrics = hhea.readUInt16BE(34);
  const offsets = Array.from({ length: glyphs + 1 }, (_, i) => (long ? loca.readUInt32BE(i * 4) : loca.readUInt16BE(i * 2) * 2));
  const advance = (g) => hmtx.readUInt16BE(Math.min(g, metrics - 1) * 4);
  return { tables, offsets, glyphs, advance, unit: head.readUInt16BE(18), map: characters(cmap),
    bbox: [36, 38, 40, 42].map((p) => head.readInt16BE(p)), ascent: hhea.readInt16BE(4), descent: hhea.readInt16BE(6), cap: tables['OS/2'].readInt16BE(88) };
}

/** code point → glyph of the Unicode subtable (format 4 or 12) */
function characters(cmap) {
  const subtables = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => ({ platform: cmap.readUInt16BE(4 + i * 8), encoding: cmap.readUInt16BE(6 + i * 8), at: cmap.readUInt32BE(8 + i * 8) }));
  const wanted = subtables.find((s) => s.platform === 3 && s.encoding === 10) || subtables.find((s) => s.platform === 3 && s.encoding === 1);
  const t = cmap.subarray(wanted.at); const map = new Map();
  if (t.readUInt16BE(0) === 12) {
    for (let i = 0; i < t.readUInt32BE(12); i += 1) {
      const [from, to, glyph] = [0, 4, 8].map((p) => t.readUInt32BE(16 + i * 12 + p));
      for (let c = from; c <= to; c += 1) map.set(c, glyph + c - from);
    }
    return map;
  }
  const n = t.readUInt16BE(6) / 2;
  for (let i = 0; i < n; i += 1) {
    const end = t.readUInt16BE(14 + i * 2); const start = t.readUInt16BE(16 + n * 2 + i * 2);
    const delta = t.readUInt16BE(16 + n * 4 + i * 2); const rangeAt = 16 + n * 6 + i * 2; const range = t.readUInt16BE(rangeAt);
    for (let c = start; c <= end && c !== 0xffff; c += 1) {
      let g = range ? t.readUInt16BE(rangeAt + range + (c - start) * 2) : c;
      if (!range || g) g = (g + delta) & 0xffff;
      if (g) map.set(c, g);
    }
  }
  return map;
}

/** The glyphs a composite outline is made of. */
function parts(outline) {
  if (!outline.length || outline.readInt16BE(0) >= 0) return [];
  const out = []; let at = 10; let flags;
  do {
    flags = outline.readUInt16BE(at); out.push(outline.readUInt16BE(at + 2));
    at += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0);
  } while (flags & 32);
  return out;
}

const sum = (b) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0)) >>> 0; return s; };
const padded = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);

/** The font with the outlines of the used glyphs only; glyph numbers stay. */
function subset(font, used) {
  const { tables, offsets, glyphs } = font;
  const outline = (g) => tables.glyf.subarray(offsets[g], offsets[g + 1]);
  const keep = new Set([0, ...used]);
  for (const g of keep) for (const part of parts(outline(g))) keep.add(part);
  const loca = Buffer.alloc((glyphs + 1) * 4); const data = []; let size = 0;
  for (let g = 0; g < glyphs; g += 1) {
    loca.writeUInt32BE(size, g * 4);
    if (keep.has(g)) { const o = padded(outline(g)); data.push(o); size += o.length; }
  }
  loca.writeUInt32BE(size, glyphs * 4);
  const head = Buffer.from(tables.head); head.writeUInt32BE(0, 8); head.writeInt16BE(1, 50);
  const made = { ...tables, head, loca, glyf: Buffer.concat(data) };
  const names = KEPT.filter((n) => made[n]);
  const top = Buffer.alloc(12 + names.length * 16);
  const power = Math.floor(Math.log2(names.length));
  top.writeUInt32BE(0x00010000, 0); top.writeUInt16BE(names.length, 4); top.writeUInt16BE((2 ** power) * 16, 6); top.writeUInt16BE(power, 8); top.writeUInt16BE((names.length - 2 ** power) * 16, 10);
  let offset = top.length;
  names.forEach((n, i) => {
    top.write(n, 12 + i * 16, 'latin1'); top.writeUInt32BE(sum(made[n]), 16 + i * 16); top.writeUInt32BE(offset, 20 + i * 16); top.writeUInt32BE(made[n].length, 24 + i * 16);
    offset += padded(made[n]).length;
  });
  return Buffer.concat([top, ...names.map((n) => padded(made[n]))]);
}

const cache = new Map();
const read = (file) => { if (!cache.has(file)) cache.set(file, parse(fs.readFileSync(path.join(DIR, file)))); return cache.get(file); };
const four = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const utf16 = (cp) => [...String.fromCodePoint(cp)].join('').split('').map((c) => four(c.charCodeAt(0))).join('');

/** One font in one document: draw() collects the glyphs, finish() writes the font. */
function embedded(doc, key, file, name) {
  const font = read(file);
  const { context } = doc;
  const ref = context.nextRef();
  const used = new Map(); // glyph → code point
  const scale = (v) => Math.round((v * 1000) / font.unit);

  function glyphsOf(text) {
    return [...String(text).normalize('NFC')].map((ch) => {
      const cp = ch.codePointAt(0); const g = font.map.get(cp === 0xa0 ? 0x20 : cp);
      if (g === undefined) throw fail(`Dieses Zeichen kann der Brief nicht darstellen: „${ch}“ (in „${String(text).slice(0, 60)}“)`, 409);
      return [g, cp];
    });
  }
  const width = (text, size) => glyphsOf(text).reduce((s, [g]) => s + font.advance(g), 0) * size / font.unit;

  function draw(page, text, { x, y, size, color, rotate = 0, opacity }) {
    if (!text) return;
    const glyphs = glyphsOf(text);
    for (const [g, cp] of glyphs) used.set(g, cp);
    page.node.setFontDictionary(PDFName.of(key), ref);
    const rad = (rotate * Math.PI) / 180; const [c, s] = [Math.cos(rad), Math.sin(rad)];
    const num = (v) => PDFNumber.of(v);
    const state = [];
    if (opacity !== undefined) {
      const gs = context.register(context.obj({ Type: 'ExtGState', ca: opacity }));
      page.node.setExtGState(PDFName.of('GSWatermark'), gs);
      state.push(PDFOperator.of(Op.SetGraphicsStateParams, [PDFName.of('GSWatermark')]));
    }
    page.pushOperators(PDFOperator.of(Op.PushGraphicsState), ...state, PDFOperator.of(Op.NonStrokingColorGray, [num(color || 0)]), PDFOperator.of(Op.BeginText),
      PDFOperator.of(Op.SetFontAndSize, [PDFName.of(key), num(size)]), PDFOperator.of(Op.SetTextMatrix, [num(c), num(s), num(-s), num(c), num(x), num(y)]),
      PDFOperator.of(Op.ShowText, [PDFHexString.of(glyphs.map(([g]) => four(g)).join(''))]), PDFOperator.of(Op.EndText), PDFOperator.of(Op.PopGraphicsState));
  }

  function finish() {
    if (!used.size) return;
    const base = `BHSUBS+${name}`;
    const bytes = subset(font, used.keys());
    const file2 = context.register(context.flateStream(bytes, { Length1: bytes.length }));
    const descriptor = context.register(context.obj({ Type: 'FontDescriptor', FontName: base, Flags: 32, FontBBox: font.bbox.map(scale), ItalicAngle: 0,
      Ascent: scale(font.ascent), Descent: scale(font.descent), CapHeight: scale(font.cap), StemV: 80, FontFile2: file2 }));
    const glyphs = [...used.keys()].sort((a, b) => a - b);
    const widths = []; for (const g of glyphs) widths.push(g, [scale(font.advance(g))]);
    const cid = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: base, CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
      FontDescriptor: descriptor, W: widths, CIDToGIDMap: 'Identity' }));
    const pairs = glyphs.map((g) => `<${four(g)}> <${utf16(used.get(g))}>`);
    const blocks = [];
    for (let i = 0; i < pairs.length; i += 100) { const part = pairs.slice(i, i + 100); blocks.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`); }
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    context.assign(ref, context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: base, Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: context.register(context.flateStream(cmap)) }));
  }

  return { draw, width, finish };
}

/** → { regular, bold, finish() } for one document */
function loadFonts(doc) {
  const regular = embedded(doc, 'BHR', 'LiberationSans-Regular.ttf', 'LiberationSans');
  const bold = embedded(doc, 'BHB', 'LiberationSans-Bold.ttf', 'LiberationSans-Bold');
  return { regular, bold, finish: () => { regular.finish(); bold.finish(); } };
}

module.exports = { loadFonts };
