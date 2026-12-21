'use strict';
/**
 * The text of a file (PDF with OCR, pages marked „Seite N:“) from the Google tool files.text, over several calls for long ones, so that each
 * stays below the gateway timeout. A file that is in Drive is read there by its id; bytes too large for one request go page by page.
 * → { text, missing }: missing says what was not read ('' = everything). A failed first call is an error (the file is tried again),
 * not an empty document.
 */
const pdfWork = require('./pdf-work');
const gateway = require('./gateway');

const MAX_PAGES = 60;
const MAX_BASE64 = 14_000_000; // what files.text and the gateway take in one request
const NO_TEXT = /kein Text gefunden/i;

async function part(email, args) {
  let out;
  try { out = await gateway.callTool(email, 'google_files_text', { ...args, format: 'json' }); } catch (e) {
    if (NO_TEXT.test(e.message)) return { text: '' };
    throw e;
  }
  try { const r = JSON.parse(out); if (typeof r.text === 'string' && 'nextPage' in r) return r; } catch { /* plain text */ }
  return { text: String(out) };
}

/** A PDF too large to hand over and not in Drive (the PDF made of a large photo): each page on its own, like one call for the whole */
async function pageByPage(email, name, pdf) {
  const count = await pdfWork.count(pdf);
  const pages = await pdfWork.cut(pdf, Array.from({ length: Math.min(count, MAX_PAGES) }, (_, i) => ({ from: i + 1, to: i + 1 })));
  return async (page) => {
    const base64 = pages[page - 1].toString('base64');
    if (base64.length > MAX_BASE64) throw new Error('Seite zu groß');
    const text = (await part(email, { name, base64, fromPage: 1 })).text.replace(/^Seite 1:\n/, '');
    return { text: text && count > 1 ? `Seite ${page}:\n${text}` : text, totalPages: count, nextPage: page < count ? page + 1 : null };
  };
}

async function textOf({ email, name, base64, fileId = null }) {
  const source = fileId ? { fileId } : { base64 };
  let read;
  try { read = fileId || base64.length <= MAX_BASE64 ? (fromPage) => part(email, { name, ...source, fromPage }) : await pageByPage(email, name, Buffer.from(base64, 'base64')); } catch (e) {
    if (!e.broken) throw e;
    return { text: '', missing: e.message }; // trying again would only hang again
  }
  const texts = []; let from = 1; let missing = '';
  for (;;) {
    let r;
    try { r = await read(from); } catch (e) {
      if (from === 1) throw e;
      missing = `ab Seite ${from} nicht gelesen (${e.message})`; break;
    }
    if (r.text) texts.push(r.text);
    if (!r.nextPage) break;
    if (r.nextPage <= from || r.nextPage > MAX_PAGES) { missing = `ab Seite ${r.nextPage} nicht gelesen${r.totalPages ? ` (${r.totalPages} Seiten)` : ''}`; break; }
    from = r.nextPage;
  }
  let text = texts.join('\n\n');
  const beyond = text.indexOf(`\nSeite ${MAX_PAGES + 1}:\n`);
  if (beyond >= 0) { text = text.slice(0, beyond).trimEnd(); missing = `nur die ersten ${MAX_PAGES} Seiten gelesen`; }
  return { text, missing };
}

module.exports = { textOf, MAX_PAGES };
