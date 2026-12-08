'use strict';
/**
 * A letter in the German layout (DIN 5008, form B, simplified for Google Docs):
 * sender line, address block, place and date on the right, subject, text, closing, name, enclosures.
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

/** → { html, problem } */
function letterHtml(l) {
  const sender = lines(l.sender); const to = lines(l.recipient);
  if (!sender.length) return { problem: 'sender fehlt: Name und Anschrift der Person, die den Brief schickt.' };
  if (to.length < 2) return { problem: 'recipient fehlt: Empfänger mit Anschrift, eine Zeile je Angabe.' };
  if (!l.subject || !String(l.body || '').trim()) return { problem: 'subject und body sind Pflicht.' };
  const place = l.place ? `${esc(l.place)}, ` : '';
  const html = `<html><body>
<p style="margin:0 0 4pt 0;font-family:Arial,sans-serif;font-size:8pt;color:#555"><u>${sender.map(esc).join(' · ')}</u></p>
${to.map((t) => `<p style="${P}">${esc(t)}</p>`).join('')}
<p style="${P};margin-top:36pt;text-align:right">${place}${esc(l.date || today())}</p>
<p style="${P};margin-top:24pt;margin-bottom:22pt"><b>${esc(l.subject)}</b></p>
${l.reference ? `<p style="${P};margin-top:-16pt;margin-bottom:22pt">${lines(l.reference).map(esc).join('<br>')}</p>` : ''}
<p style="${P};margin-bottom:11pt">${esc(l.salutation || 'Sehr geehrte Damen und Herren,')}</p>
${bodyHtml(l.body)}
<p style="${P};margin-top:11pt">${esc(l.closing || 'Mit freundlichen Grüßen')}</p>
<p style="${P};margin-top:36pt">${lines(l.signature || sender[0]).map(esc).join('<br>')}</p>
${lines(l.enclosures).length ? `<p style="${P};margin-top:22pt"><b>Anlagen</b></p>${lines(l.enclosures).map((a) => `<p style="${P}">${esc(a)}</p>`).join('')}` : ''}
</body></html>`;
  return { html };
}

module.exports = { letterHtml, bodyHtml, today, lines };
