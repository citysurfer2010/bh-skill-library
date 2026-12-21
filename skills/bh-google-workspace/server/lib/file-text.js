'use strict';
/** Text of a file from memory: PDF (with OCR for scans), images, Word, Excel and plain text. */
const zlib = require('zlib');
const { PDFTOTEXT, TESSERACT } = require('./config.js');
const { ocrPdfPage, run } = require('./pdf-ocr.js');

const OCR_PAGES = 8;
const OCR_BUDGET_MS = 70_000;
const MAX_UNPACKED = 20_000_000;
const XML = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' };
const decodeXml = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (e) => XML[e]).replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => { try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); } catch { return ''; } });
// Control characters and lone surrogates make model APIs refuse the whole request.
const clean = (s) => s.replace(/\f/g, '\n').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/g, '').toWellFormed().replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The wanted entries of a ZIP, with a size limit against ZIP bombs. */
function unzip(buf, wanted) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('Datei ist beschädigt');
  const files = {}; let pos = buf.readUInt32LE(end + 16); let total = 0;
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Datei ist beschädigt');
    const nameLen = buf.readUInt16LE(pos + 28); const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    if (wanted.test(name)) {
      const at = buf.readUInt32LE(pos + 42); const size = buf.readUInt32LE(pos + 20);
      const from = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
      const raw = buf.subarray(from, from + size);
      const data = buf.readUInt16LE(pos + 10) ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNPACKED }) : raw;
      total += data.length;
      if (total > MAX_UNPACKED) throw new Error('Datei ist zu groß');
      files[name] = data.toString('utf8');
    }
    pos += 46 + nameLen + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  return files;
}

const docx = (buf) => decodeXml(Object.values(unzip(buf, /^word\/document\.xml$/)).join('').replace(/<w:tab\/>|<\/w:tc>/g, '\t').replace(/<w:br[^>]*>|<\/w:p>|<\/w:tr>/g, '\n').replace(/<[^>]+>/g, ''));

function xlsx(buf) {
  const files = unzip(buf, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
  const textOf = (x) => decodeXml([...x.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
  const shared = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  return Object.keys(files).filter((n) => n.includes('/sheet')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((n, i) => {
    const rows = [...files[n].matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attr, body = '']) => {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
      return /t="s"/.test(attr) ? shared[Number(v)] ?? '' : /t="inlineStr"/.test(attr) ? textOf(body) : decodeXml(v);
    }).join('\t'));
    return `Blatt ${i + 1}:\n${rows.join('\n')}`;
  }).join('\n\n');
}

/** pdftotext separates pages by a form feed; with more than one page each gets „Seite N:“ like the OCR path (the DMS splits files by it). */
function pageLabels(text) {
  const pages = text.split('\f'); while (pages.length > 1 && !pages.at(-1).trim()) pages.pop();
  return pages.length > 1 ? pages.map((t, i) => `Seite ${i + 1}:\n${t.trim()}`).join('\n\n') : text;
}

async function pdf(buf) {
  const text = (await run(PDFTOTEXT, ['-layout', '-', '-'], buf, 45, 'pdftotext')).toString('utf8');
  if (text.replace(/\s+/g, '').length >= 100) return { text: pageLabels(text), how: 'PDF-Text' };
  const pages = []; const until = Date.now() + OCR_BUDGET_MS;
  for (let p = 1; p <= OCR_PAGES && Date.now() < until; p++) {
    try { pages.push(`Seite ${p}:\n${(await ocrPdfPage(buf, p)).trim()}`); } catch (e) {
      if (!pages.length) throw e;
      break;
    }
  }
  return { text: pages.join('\n\n'), how: `Texterkennung, bis zu ${OCR_PAGES} Seiten` };
}

const kindOf = (name, mime) => {
  const ext = (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (/^(png|jpe?g|tiff?|bmp|webp|gif)$/.test(ext) || /^image\/(png|jpe?g|tiff|bmp|webp|gif)$/.test(mime || '')) return 'image';
  if (/^(txt|csv|md|html?|xml|json|ics|eml|vcf)$/.test(ext) || /^text\//.test(mime || '')) return 'text';
  return null;
};

/** → { text, how } or an error that names the reason. */
async function fileText(buf, { name, mime } = {}) {
  const kind = kindOf(name, mime);
  if (!kind) throw new Error(`Dateityp wird nicht unterstützt: ${name || mime || 'unbekannt'}`);
  const r = kind === 'pdf' ? await pdf(buf)
    : kind === 'image' ? { text: (await run(TESSERACT, ['-l', 'deu+eng', '-', '-'], buf, 60, 'tesseract')).toString('utf8'), how: 'Texterkennung' }
      : kind === 'docx' ? { text: docx(buf), how: 'Word' }
        : kind === 'xlsx' ? { text: xlsx(buf), how: 'Excel' }
          : { text: buf.toString('utf8'), how: 'Text' };
  return { ...r, text: clean(r.text) };
}

module.exports = { fileText, kindOf, unzip, pageLabels };
