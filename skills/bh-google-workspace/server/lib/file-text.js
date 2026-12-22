'use strict';
/** Text of a file from memory: PDF (with OCR for scans), images, Word, Excel and plain text. */
const zlib = require('zlib');
const { PDFTOTEXT, TESSERACT } = require('./config.js');
const ocr = require('./pdf-ocr.js');
const { run } = ocr;

const OCR_PAGES = 8;
const OCR_BUDGET_MS = 70_000; // no further page is started after this
const CALL_MS = 95_000; // every time limit ends here: below the 110 s an app waits for one call
const UNREAD = '[Seite nicht gelesen]';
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

const SPARSE = 20; // characters: a page with less in the text layer may be a scan
const pagesOfLayer = (text) => { const pages = text.split('\f'); if (pages.length > 1 && !pages.at(-1).trim()) pages.pop(); return pages; }; // pdftotext ends every page with a form feed

/** Text PDF: whole pages from fromPage, as many as fit into maxChars (at least one), up to but not including page `stop`.
 *  With more than one page each gets „Seite N:“ like the OCR path (the DMS splits files by it). */
function textPages(text, fromPage, maxChars, pages = pagesOfLayer(text), stop = null, unread = []) {
  const out = []; let size = 0; let p = fromPage;
  for (; p <= pages.length && p !== stop; p++) {
    const block = pages.length > 1 ? `Seite ${p}:\n${pages[p - 1].trim()}` : text;
    if (out.length && size + block.length > maxChars) break;
    out.push(block); size += block.length + 2;
  }
  return { text: out.join('\n\n').slice(0, maxChars), how: 'PDF-Text', totalPages: pages.length, nextPage: p <= pages.length ? p : null, ...skipped(unread.filter((u) => u < p)) };
}
const skipped = (unread) => (unread.length ? { unread } : {});
/** Mixed files (21.12.2026): pages with next to no text are read by OCR, within the budget of one call; the first one left out ends
 *  this part. A page that is empty after OCR is read. A page that runs out of time as the first of a call is reported as unread. */
async function mixedPages(buf, text, fromPage, maxChars, hard) {
  const unread = [];
  const pages = pagesOfLayer(text); const until = Date.now() + OCR_BUDGET_MS; let slowest = 0; let done = 0; let stop = null;
  for (let p = fromPage, size = 0; pages.length > 1 && p <= pages.length && size <= maxChars; size += pages[p - 1].length, p++) {
    if (pages[p - 1].replace(/\s+/g, '').length >= SPARSE) continue;
    const start = Date.now();
    if (done >= OCR_PAGES || (done && start + slowest > until)) { stop = p; break; }
    try {
      const seen = (await ocr.ocrPdfPage(buf, p, undefined, hard)).trim();
      if (seen.length > pages[p - 1].trim().length) pages[p - 1] = seen;
    } catch (e) {
      if (p !== fromPage) { stop = p; break; } // the next call starts here and has the whole time for it
      if (!e.timeout) throw e;
      unread.push(p); pages[p - 1] = pages[p - 1].trim() || UNREAD;
    }
    done += 1; slowest = Math.max(slowest, Date.now() - start);
  }
  return textPages(text, fromPage, maxChars, pages, stop, unread);
}
const pageLabels = (text) => textPages(text, 1, Infinity).text;

/** Scan: at most OCR_PAGES pages from fromPage, one after the other. A page is only started when it is likely to end within the budget.
 *  A page that runs out of time as the first of a call (with both attempts) is reported as unread, the rest is still read. */
async function ocrPages(buf, fromPage, total, hard) {
  const unread = []; const out = []; const until = Date.now() + OCR_BUDGET_MS; let slowest = 0; let p = fromPage;
  for (; (!total || p <= total) && p < fromPage + OCR_PAGES; p++) {
    const start = Date.now();
    if (out.length && start + slowest > until) break;
    try { out.push(`Seite ${p}:\n${(await ocr.ocrPdfPage(buf, p, undefined, hard)).trim()}`); } catch (e) {
      if (e.timeout && total && p === fromPage) { out.push(`Seite ${p}:\n${UNREAD}`); unread.push(p); }
      else if (!out.length) throw e;
      else return { text: out.join('\n\n'), how: 'Texterkennung', totalPages: total, nextPage: total ? p : null, ...skipped(unread) }; // without a page count the error is the end of the file
    }
    slowest = Math.max(slowest, Date.now() - start);
  }
  return { text: out.join('\n\n'), how: 'Texterkennung', totalPages: total, nextPage: !total || p <= total ? p : null, ...skipped(unread) };
}

async function pdf(buf, fromPage, maxChars) {
  const hard = Date.now() + CALL_MS;
  const text = (await run(PDFTOTEXT, ['-layout', '-', '-'], buf, 45, 'pdftotext')).toString('utf8');
  if (text.replace(/\s+/g, '').length >= 100) return mixedPages(buf, text, fromPage, maxChars, hard);
  return ocrPages(buf, fromPage, text.split('\f').length - 1, hard); // pdftotext ends every page with a form feed, scans included: the page count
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

/**
 * → { text, how } or an error that names the reason. PDFs are read from page fromPage (default 1) and also give totalPages and
 * nextPage: the first page that is not in the text, null when nothing is missing. maxChars cuts text PDFs at a page border.
 */
async function fileText(buf, { name, mime, fromPage = 1, maxChars = Infinity } = {}) {
  const kind = kindOf(name, mime);
  if (!kind) throw new Error(`Dateityp wird nicht unterstützt: ${name || mime || 'unbekannt'}`);
  const r = kind === 'pdf' ? await pdf(buf, Math.max(Math.trunc(Number(fromPage)) || 1, 1), maxChars)
    : kind === 'image' ? { text: (await run(TESSERACT, ['-l', 'deu+eng', '-', '-'], buf, 60, 'tesseract')).toString('utf8'), how: 'Texterkennung' }
      : kind === 'docx' ? { text: docx(buf), how: 'Word' }
        : kind === 'xlsx' ? { text: xlsx(buf), how: 'Excel' }
          : { text: buf.toString('utf8'), how: 'Text' };
  return { ...r, text: clean(r.text) };
}

module.exports = { fileText, kindOf, unzip, pageLabels };
