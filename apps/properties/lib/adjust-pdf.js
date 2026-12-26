'use strict';
/** The letter on A4 with the same window field as the statement letter. */
const { PDFDocument, rgb } = require('pdf-lib');
const { loadFonts } = require('./pdf-font');
const { wrap } = require('./letter-pdf');

const MM = 72 / 25.4;
const A4 = [210 * MM, 297 * MM];
const LEFT = 25; const WIDTH = 165; const BOTTOM = 277; const SIZE = 10; const LINE = 4.6;

/** content: lib/adjust-letter.build → Buffer; draft: watermark */
async function render(content, { draft = false } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(content.subject); doc.setProducer('BH Immobilien'); doc.setCreator('BH Immobilien');
  const fonts = loadFonts(doc);
  let page = doc.addPage(A4); let y = 100;
  const text = (value, x, top, size = SIZE, font = fonts.regular) => font.draw(page, value, { x: x * MM, y: A4[1] - top * MM, size });
  const paragraph = (value, font = fonts.regular) => {
    for (const line of wrap(font, value, SIZE, WIDTH)) {
      if (y + LINE > BOTTOM) { page = doc.addPage(A4); y = 25; }
      text(line, LEFT, y + 3.4, SIZE, font); y += LINE;
    }
    y += 3;
  };
  const sender = wrap(fonts.regular, content.sender, 7, 80);
  sender.forEach((l, i) => text(l, LEFT, 48.8 - (sender.length - 1 - i) * 2.6, 7));
  page.drawRectangle({ x: LEFT * MM, y: A4[1] - 49.8 * MM, width: 80 * MM, height: 0.2 * MM, color: rgb(0, 0, 0) });
  const address = content.recipient.flatMap((l) => wrap(fonts.regular, l, 10, 75));
  const step = Math.min(4.2, 17 / Math.max(1, address.length - 1));
  address.forEach((l, i) => text(l, LEFT, 71.4 + i * step, address.length > 6 ? 8 : 10));
  text(content.place_date, 140, 94);
  paragraph(content.subject, fonts.bold);
  y += 3;
  paragraph(content.salutation);
  for (const part of content.paragraphs) paragraph(part);
  paragraph(content.closing.join('\n'));
  if (draft) for (const p of doc.getPages()) fonts.bold.draw(p, 'ENTWURF', { x: p.getWidth() * 0.17, y: p.getHeight() * 0.27, size: 110, rotate: 55, opacity: 0.18 });
  fonts.finish();
  return Buffer.from(await doc.save());
}

module.exports = { render };
