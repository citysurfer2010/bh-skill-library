'use strict';
/** The proof of dispatch as a PDF: ways, times, addresses, the text of the e-mail, checksums, job and tracking numbers, price. */
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { dayTime, amountText, euro } = require('./format');
const { trackingUrl } = require('./tracking-link');
const markup = require('./mail-markup');

const WIDTH = 595; const HEIGHT = 842; const LEFT = 56; const LINE = 14;
const REGISTERED = { none: '', einwurf: 'Einschreiben Einwurf', einschreiben: 'Einschreiben' };

function lines({ s, attachments, deliveries }, sender) {
  const out = [['Versandnachweis', 16, true], [`${s.number} · ${s.title}`, 11, true], ['']];
  const add = (label, value) => { if (value) out.push([`${label}: ${value}`]); };
  add('Art', s.kind); add('Absender', sender); add('Betreff', s.subject); add('Betrag', amountText(s.amount_cents)); add('Bezug', s.context); add('Vorgang', s.case_ref);
  for (const d of deliveries.filter((x) => x.state === 'gesendet' || x.state === 'zugestellt')) {
    out.push([''], [d.channel === 'email' ? 'E-Mail' : ['Brief per Post', REGISTERED[d.registered]].filter(Boolean).join(', '), 11, true]);
    add('Empfänger', d.to_name); add(d.channel === 'email' ? 'E-Mail-Adresse' : 'Anschrift', d.to_address);
    add('Gesendet', dayTime(d.sent_at)); add('Zugestellt', dayTime(d.delivered_at)); add(d.channel === 'email' ? 'Nachrichten-ID' : 'Auftragsnummer', d.external_id);
    add('Sendungsnummer', d.tracking); add('Sendungsverfolgung', trackingUrl(d.tracking)); add('Kennung', d.token); if (d.channel === 'post') add('Preis', d.price_cents === null ? '' : euro(d.price_cents)); add('Ausgelöst von', d.actor);
  }
  const mail = deliveries.find((d) => d.channel === 'email' && d.sent_at);
  if (mail) out.push([''], ['Text der E-Mail', 11, true], ...(markup.toText(mail.body) || '(Standardtext)').split('\n').map((l) => [l]));
  out.push([''], ['Dokumente (SHA-256)', 11, true]);
  for (const a of attachments) out.push([`${a.name}, ${a.pages} Seite(n)`], [a.sha256, 8]);
  return out;
}

async function build(all, sender) {
  const doc = await PDFDocument.create();
  const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  const known = new Set(fonts[0].getCharacterSet());
  const safe = (t) => [...String(t)].map((c) => (known.has(c.codePointAt(0)) ? c : c === '\t' ? ' ' : '?')).join('');
  let page = doc.addPage([WIDTH, HEIGHT]); let y = HEIGHT - 60;
  for (const [text, size = 10, bold = false] of lines(all, sender)) {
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

module.exports = { build, lines };
