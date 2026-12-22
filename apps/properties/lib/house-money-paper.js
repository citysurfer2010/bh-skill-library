'use strict';
/**
 * What the model gets to see of an owners' statement: the text with its columns, or for a scan the picture of each page (pattern
 * apps/finance/lib/pdf-scan.js; reading a scan as text takes minutes and mixes up the columns).
 */
const gateway = require('./gateway');
const { fail } = require('./errors');

const PAGES = 12; // the single statement of a flat stands at the front; heating bills and reports follow
const SHOWN = 6;
const MAX_TEXT = 40_000;
const ENOUGH = 200; // letters of a page that has a text of its own
const MIN_SIDE = 300; // smaller pictures are logos
const BLANK = 0.1; // the back of a scanned sheet is far smaller than its fullest page
const MAX_IMAGES = 12 * 1024 * 1024;

async function open(bytes) {
  const { getDocumentProxy } = await import('unpdf');
  try { return await getDocumentProxy(new Uint8Array(bytes)); } catch { throw fail('Der Beleg ist kein lesbares PDF', 409); }
}

const letters = async (doc, n) => (await (await doc.getPage(n)).getTextContent()).items.reduce((s, i) => s + (i.str || '').trim().length, 0);

async function picture(doc, n) {
  const { extractImages } = await import('unpdf');
  const images = (await extractImages(doc, n, { format: 'png' }).catch(() => [])).filter((i) => i.width >= MIN_SIDE && i.height >= MIN_SIDE);
  const page = images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return page ? Buffer.from(page.data) : null;
}

/** Every page as text or picture: a paper put together from a letter and scans has both. */
async function pagesOf(doc) {
  const out = [];
  for (let n = 1; n <= Math.min(PAGES, doc.numPages); n += 1) {
    if (await letters(doc, n) >= ENOUGH) out.push({ n, text: true });
    // neither text nor picture: letters drawn as lines, the tool renders and reads such a page
    else { const image = await picture(doc, n); out.push(image ? { n, image } : { n, text: true }); }
  }
  const largest = Math.max(0, ...out.map((p) => p.image?.length || 0));
  return out.filter((p) => p.text || p.image.length > largest * BLANK).slice(0, SHOWN);
}

async function textOf(bytes, name, pages, user) {
  const out = JSON.parse(await gateway.callTool(user.email, 'google_files_text', { name, base64: Buffer.from(bytes).toString('base64'), fromPage: pages[0], toPage: pages.at(-1), format: 'json' }));
  return String(out.text || '').slice(0, MAX_TEXT);
}

/** → { content for the model, images: count } */
async function contentOf(bytes, name, user) {
  const pages = await pagesOf(await open(bytes));
  if (!pages.length) throw fail('Im Beleg steht weder Text noch ein lesbares Seitenbild. Bitte die Zeilen von Hand eintragen.', 409);
  const written = pages.filter((p) => p.text).map((p) => p.n);
  const drawn = []; let size = 0;
  for (const p of pages.filter((x) => x.image)) { size += p.image.length; if (size > MAX_IMAGES) break; drawn.push(p); }
  // text pages in one row only, else the tool would read the scans between them as well
  const row = written.filter((n, i) => n === written[0] + i);
  const text = row.length ? await textOf(bytes, name, row, user) : '';
  if (!drawn.length) return { content: text, images: 0 };
  return { images: drawn.length, content: [{ type: 'text', text: `${text ? `Pages with text:\n${text}\n\n` : ''}Scanned pages as images: ${drawn.map((p) => p.n).join(', ')}.` },
    ...drawn.map((p) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${p.image.toString('base64')}` } }))] };
}

module.exports = { contentOf };
