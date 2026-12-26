'use strict';
/** Plain lines as a PDF: each line [text, size = 10, bold = false], wrapped at the margin, new pages as needed. */
const { PDFDocument, StandardFonts } = require('pdf-lib');

const WIDTH = 595; const HEIGHT = 842; const LEFT = 56; const LINE = 14;

async function render(lines) {
  const doc = await PDFDocument.create();
  const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  const known = new Set(fonts[0].getCharacterSet());
  const safe = (t) => [...String(t)].map((c) => (known.has(c.codePointAt(0)) ? c : c === '\t' ? ' ' : '?')).join('');
  let page = doc.addPage([WIDTH, HEIGHT]); let y = HEIGHT - 60;
  for (const [text, size = 10, bold = false] of lines) {
    const font = fonts[bold ? 1 : 0];
    const parts = []; let line = '';
    for (const word of safe(text).split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > WIDTH - 2 * LEFT) { parts.push(line); line = word; } else line = next;
    }
    for (const part of [...parts, line]) {
      if (y < 60) { page = doc.addPage([WIDTH, HEIGHT]); y = HEIGHT - 60; }
      if (part) page.drawText(part, { x: LEFT, y, size, font });
      y -= Math.max(LINE, size + 6);
    }
  }
  return Buffer.from(await doc.save());
}

module.exports = render;
