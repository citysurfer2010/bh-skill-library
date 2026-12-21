'use strict';
/**
 * Scanned PDFs (21.12.2026): a scan has no text layer, only a picture per page. We take the largest picture of the
 * first pages as PNG and hand it to the image model, just like a photo upload. No rendering, no native canvas.
 */
const PAGES = 2;
const MIN_SIDE = 300; // smaller pictures are logos or stamps, not a page
const MAX_BYTES = 12 * 1024 * 1024;

/** → [{ mime: 'image/png', data: Buffer }] (may be empty) */
async function pageImages(buffer) {
  const { getDocumentProxy, extractImages } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buffer));
  const out = []; let total = 0;
  for (let n = 1; n <= Math.min(PAGES, doc.numPages); n++) {
    const images = await extractImages(doc, n, { format: 'png' }).catch(() => []);
    const page = images.filter((i) => i.width >= MIN_SIDE && i.height >= MIN_SIDE).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!page) continue;
    const data = Buffer.from(page.data);
    if (total + data.length > MAX_BYTES) break;
    total += data.length; out.push({ mime: 'image/png', data });
  }
  return out;
}

module.exports = { pageImages, PAGES, MIN_SIDE };
