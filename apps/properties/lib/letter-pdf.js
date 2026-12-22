'use strict';
/**
 * Lays the content of a letter out on A4 (window field for LetterXpress, also with registered mail), followed by the chosen pages of
 * the attachments. Nothing is cut off: cells wrap, tables go on with their head, a word wider than its column is broken.
 */
const { PDFDocument, rgb } = require('pdf-lib');
const qrcode = require('qrcode-generator');
const { loadFonts } = require('./pdf-font');
const pages = require('./pdf-pages');

const MM = 72 / 25.4;
const A4 = [210 * MM, 297 * MM];
const LEFT = 25; const RIGHT = 190; const BOTTOM = 277; const WIDTH = RIGHT - LEFT;
const SIZE = 9.5; const LINE = 4.3;
const GREY = { head: 0.85, soft: 0.94, strong: 0.8 };

function wrap(font, text, size, width) {
  const out = [];
  for (const paragraph of String(text ?? '').split('\n')) {
    let line = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.width(next, size) <= width * MM) { line = next; continue; }
      if (line) out.push(line);
      while (font.width(word, size) > width * MM) {
        let cut = [...word].length - 1;
        while (cut > 1 && font.width([...word].slice(0, cut).join(''), size) > width * MM) cut -= 1;
        out.push([...word].slice(0, cut).join('')); word = [...word].slice(cut).join('');
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

/** The pages of the letter itself; y is measured in mm from the top. */
function writer(doc, fonts, header) {
  const own = []; let page; let y;
  const text = (value, x, top, { size = SIZE, bold = false, right = false } = {}) => {
    const font = bold ? fonts.bold : fonts.regular;
    font.draw(page, value, { x: x * MM - (right ? font.width(value, size) : 0), y: A4[1] - top * MM, size });
  };
  const box = (x, top, width, height, grey) => page.drawRectangle({ x: x * MM, y: A4[1] - (top + height) * MM, width: width * MM, height: height * MM, color: rgb(grey, grey, grey) });
  const newPage = (top = 33) => {
    page = doc.addPage(A4); own.push(page); y = top;
    const lines = wrap(fonts.regular, `Nebenkostenabrechnung:  ${header}`, 8.5, WIDTH);
    lines.forEach((l, i) => text(l, LEFT, 18 + i * 3.6, { size: 8.5 }));
  };
  const ensure = (height, again) => { if (y + height > BOTTOM) { newPage(); again?.(); } };

  /** Flowing text at the current place. */
  function paragraph(value, { bold = false, size = SIZE, gap = 2.6, width = WIDTH } = {}) {
    for (const line of wrap(bold ? fonts.bold : fonts.regular, value, size, width)) { ensure(LINE); text(line, LEFT, y + 3.2, { size, bold }); y += LINE; }
    y += gap;
  }

  /** columns: [{ width, right }]; rows: [{ cells, bold, grey }]; head is repeated on every page. */
  function table(columns, rows, { head, size = 8 } = {}) {
    const height = size * 0.44;
    const lay = (row) => {
      const font = row.bold ? fonts.bold : fonts.regular;
      const cells = columns.map((c, i) => wrap(font, row.cells[i] ?? '', size, c.width - 1.4));
      return { ...row, cells, height: Math.max(1, ...cells.map((c) => c.length)) * height + 1.8 };
    };
    const draw = (row) => {
      if (row.grey) box(LEFT, y, WIDTH, row.height, row.grey);
      let x = LEFT;
      columns.forEach((c, i) => {
        row.cells[i].forEach((line, n) => text(line, c.right ? x + c.width - 0.7 : x + 0.7, y + 3.3 + n * height, { size, bold: row.bold, right: c.right }));
        x += c.width;
      });
      y += row.height;
    };
    const heading = head && lay({ cells: head, bold: true, grey: GREY.head });
    const laid = rows.map(lay);
    ensure((heading?.height || 0) + (laid[0]?.height || 0));
    if (heading) draw(heading);
    for (const row of laid) { ensure(row.height, () => heading && draw(heading)); draw(row); }
  }

  return { text, box, paragraph, table, ensure, newPage, pages: own, get page() { return page; }, get y() { return y; }, set y(v) { y = v; } };
}

function qrDraw(w, value, x, top, size) {
  const code = qrcode(0, 'M');
  code.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  code.addData(value, 'Byte'); code.make();
  const n = code.getModuleCount(); const dot = size / n;
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (code.isDark(r, c)) w.box(x + c * dot, top + r * dot, dot + 0.02, dot + 0.02, 0);
}

function firstPage(w, fonts, content) {
  w.newPage();
  // The window is 45 to 90 mm from the top (form sheet of LetterXpress for registered mail): return line up to 50 mm, 50 to 67 mm stay
  // empty for the code of the registered letter, recipient from 67 to 90 mm.
  const sender = wrap(fonts.regular, content.sender, 7, 80);
  sender.forEach((l, i) => w.text(l, LEFT, 48.8 - (sender.length - 1 - i) * 2.6, { size: 7 }));
  w.box(LEFT, 49.6, 80, 0.2, 0);
  const address = content.recipient.flatMap((l) => wrap(fonts.regular, l, 10, 75));
  const step = Math.min(4.2, 17 / Math.max(1, address.length - 1));
  address.forEach((l, i) => w.text(l, LEFT, 71.4 + i * step, { size: address.length > 6 ? 8 : 10 }));
  w.text(content.place_date, RIGHT, 94, { right: true });
  w.y = 100;
  for (const [i, subject] of content.subjects.entries()) w.paragraph(subject, { bold: true, size: i ? 9.5 : 11, gap: 0.4 });
  w.y += 5;
  w.paragraph(content.salutation);
  for (const part of content.body) w.paragraph(part.text, { bold: part.bold });
  if (content.payment) {
    const rows = content.payment.map(([k, v]) => ({ key: k, lines: wrap(fonts.regular, v, SIZE, content.qr ? 87 : 127) }));
    const height = Math.max(rows.reduce((s, r) => s + r.lines.length * LINE, 0), content.qr ? 34 : 0);
    w.ensure(height);
    const top = w.y;
    let y = top;
    for (const r of rows) { w.text(r.key, LEFT, y + 3.2); r.lines.forEach((l) => { w.text(l, LEFT + 36, y + 3.2); y += LINE; }); }
    if (content.qr) { qrDraw(w, content.qr, RIGHT - 30, top, 28); w.text('GiroCode für Ihre Banking-App', RIGHT - 1, top + 32, { size: 7, right: true }); }
    w.y = top + height + 3;
  }
  const closing = content.closing.filter(Boolean);
  w.ensure(closing.length * LINE + 6);
  w.y += 4;
  for (const line of closing) w.paragraph(line, { gap: 0 });
}

function detailPage(w, fonts, content, labels) {
  const p = content.page;
  w.newPage(27);
  w.paragraph(p.title, { bold: true, size: 11, gap: 4 });
  w.table([{ width: 46 }, { width: 24 }, { width: 8 }, { width: 24 }, { width: 43, right: true }, { width: 20, right: true }], p.periods.map(([label, from, to, n]) => ({ cells: [label, from, '-', to, 'Tage:', n] })), { size: 9 });
  w.y += 6;
  if (p.costs) {
    const c = p.costs;
    w.table([{ width: 47 }, { width: 22, right: true }, { width: 36 }, { width: 22, right: true }, { width: 17, right: true }, { width: 21, right: true }],
      [...c.rows.map((cells) => ({ cells })), { cells: ['Summe', '', '', '', '', c.sum], bold: true, grey: GREY.soft }], { head: ['Kostenposition', 'Gesamtkosten', 'Verteilungsschlüssel', 'Ihre Einheit', 'Tage', 'Ihr Anteil'] });
    w.y += 3;
    for (const note of c.notes) w.paragraph(note, { size: 7.5, gap: 0 });
    if (c.co2) { w.y += 1.5; w.paragraph(c.co2, { size: 8.5, gap: 0 }); }
    w.y += 6;
    w.ensure((c.summary.length + 2) * 5.5);
    const two = [{ width: 125 }, { width: 40, right: true }];
    w.table(two, [...c.summary.map((cells) => ({ cells, bold: cells[0] === 'Ihr Kostenanteil' })), { cells: c.result, bold: true, grey: GREY.strong }], { head: ['Zusammenfassung der Abrechnung', ''] });
    w.y += 4;
    for (const line of c.advances) w.paragraph(line, { size: 8.5, gap: 0.5 });
  }
  if (p.repairs) {
    const r = p.repairs;
    w.y += 7;
    const rows = [...r.rows.map((cells) => ({ cells })), r.before && { cells: r.before, grey: GREY.soft }, { cells: r.total, bold: true, grey: GREY.strong }].filter(Boolean);
    w.table([{ width: 135 }, { width: 30, right: true }], rows, { head: ['Reparaturkosten (keine Betriebskosten, gesonderte Position)', ''] });
  }
  if (labels.length) {
    w.y += 10;
    w.ensure(12);
    w.paragraph('Anlage:', { gap: 0.5 });
    w.box(LEFT, w.y - 1, fonts.regular.width('Anlage:', SIZE) / MM, 0.2, 0); // underlined, as in the model
    for (const label of labels) w.paragraph(`++ ${label}`, { gap: 0 });
  }
}

/**
 * content: lib/letter-data.compose · attachments: [{ label, pages, bytes }] · draft: watermark, an unreadable attachment is named
 * instead of failing. → { bytes, pages, problems }
 */
async function render(content, attachments, { draft = false } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(content.mail.subject); doc.setProducer('BH Immobilien'); doc.setCreator('BH Immobilien');
  const fonts = loadFonts(doc);
  const w = writer(doc, fonts, content.header);
  firstPage(w, fonts, content);
  detailPage(w, fonts, content, attachments.map((a) => a.label));
  w.pages.forEach((page, i) => {
    const label = `Seite ${i + 1} von ${w.pages.length}`;
    fonts.regular.draw(page, label, { x: RIGHT * MM - fonts.regular.width(label, 9), y: 10 * MM, size: 9 });
  });
  const problems = [];
  for (const a of attachments) {
    try { await pages.append(doc, a.bytes, a.pages, a.label); } catch (e) { if (!draft) throw e; problems.push(e.message); }
  }
  if (draft) {
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      fonts.bold.draw(page, 'ENTWURF', { x: width * 0.17, y: height * 0.27, size: 110, rotate: 55, opacity: 0.18 });
    }
  }
  fonts.finish();
  const bytes = Buffer.from(await doc.save());
  return { bytes, pages: doc.getPageCount(), problems };
}

module.exports = { render, wrap };
