'use strict';
/**
 * A letter in the German layout (DIN 5008, form B, simplified for Google Docs):
 * sender line, address block, place and date on the right, subject, text, closing, name, enclosures.
 * The address sits in the window field (67 to 90 mm from the top), so print services such as LetterXpress read it and the code of a
 * registered letter fits between sender and address: the space around the sender line is set in tools/docs/create-letter.js.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const lines = (v) => (Array.isArray(v) ? v : String(v ?? '').split('\n')).map((l) => String(l).trim()).filter(Boolean);
const FONT = 'font-family:Arial,sans-serif;font-size:11pt;line-height:1.15';
const P = `margin:0;${FONT}`;

/** Today in Berlin as TT.MM.JJJJ. */
function today(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}.${p.year}`;
}

/** Text paragraphs: blank lines separate paragraphs, single line breaks stay; lines with "- " become a list. */
function bodyHtml(text) {
  return String(text ?? '').trim().split(/\n\s*\n/).map((block) => {
    const rows = block.split('\n');
    if (rows.every((r) => /^\s*[-•]\s+/.test(r))) return `<ul style="margin:0 0 11pt 0">${rows.map((r) => `<li style="${FONT}">${esc(r.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
    return `<p style="${P};margin-bottom:11pt">${rows.map(esc).join('<br>')}</p>`;
  }).join('');
}

// Google ignores margins after a table and splits <br> into paragraphs: empty paragraphs make the gaps.
const GAP = `<p style="${P}">&nbsp;</p>`;
const SMALL = 'margin:0;font-family:Arial,sans-serif;font-size:9pt;line-height:1.3';
const CELL = 'border:none;padding:0;vertical-align:top';
/** Address left, and on the right the contact person with phone and e-mail and the date (DIN 5008 info block). */
// Address lines up to six, padded: the subject then always starts below the window field, whatever the address length.
const ADDRESS_LINES = 6;
// 10 pt and single spacing, so that five lines end above 90 mm, six with a little less spacing.
const addressHtml = (to) => [...to, ...Array(Math.max(0, ADDRESS_LINES - to.length)).fill('')].map((t) => `<p style="margin:0;font-family:Arial,sans-serif;font-size:10pt;line-height:${to.length >= ADDRESS_LINES ? 0.88 : 1}">${t ? esc(t) : '&nbsp;'}</p>`).join('');
function contactBlock(to, l, place) {
  const date = `${place}${esc(l.date || today())}`;
  const c = l.contact && typeof l.contact === 'object' && !Array.isArray(l.contact) ? l.contact : null;
  const info = c ? [c.name && ['Ansprechpartner', c.name], c.phone && ['Telefon', c.phone], c.email && ['E-Mail', c.email]].filter(Boolean) : lines(l.contact).map((x) => [null, x]);
  if (!info.length) return `${addressHtml(to)}\n<p style="${P};text-align:right">${date}</p>`;
  const right = `${info.map(([k, v]) => `<p style="${SMALL}">${k ? `${k}: ` : ''}${esc(v)}</p>`).join('')}<p style="${SMALL};margin-top:6pt">${date}</p>`;
  return `<table style="border-collapse:collapse;border:none;width:100%"><tr><td style="${CELL};width:62%">${addressHtml(to)}</td><td style="${CELL}">${right}</td></tr></table>`;
}

/** → { html, problem } */
function letterHtml(l) {
  const sender = lines(l.sender); const to = lines(l.recipient);
  if (!sender.length) return { problem: 'sender fehlt: Name und Anschrift der Person, die den Brief schickt.' };
  if (to.length < 2) return { problem: 'recipient fehlt: Empfänger mit Anschrift, eine Zeile je Angabe.' };
  if (!l.subject || !String(l.body || '').trim()) return { problem: 'subject und body sind Pflicht.' };
  const place = l.place ? `${esc(l.place)}, ` : '';
  const html = `<html><body>
<p style="margin:0 0 4pt 0;font-family:Arial,sans-serif;font-size:8pt;color:#555"><u>${sender.map(esc).join(' · ')}</u></p>
${contactBlock(to, l, place)}
${GAP}<p style="${P}"><b>${esc(l.subject)}</b></p>${lines(l.reference).map((r) => `<p style="${P}">${esc(r)}</p>`).join('')}${GAP}
<p style="${P};margin-bottom:11pt">${esc(l.salutation || 'Sehr geehrte Damen und Herren,')}</p>
${bodyHtml(l.body)}
<p style="${P};margin-top:11pt">${esc(l.closing || 'Mit freundlichen Grüßen')}</p>
<p style="${P};margin-top:36pt">${lines(l.signature || sender[0]).map(esc).join('<br>')}</p>
${lines(l.enclosures).length ? `<p style="${P};margin-top:22pt"><b>Anlagen</b></p>${lines(l.enclosures).map((a) => `<p style="${P}">${esc(a)}</p>`).join('')}` : ''}
</body></html>`;
  return { html };
}

module.exports = { letterHtml, bodyHtml, today, lines };
