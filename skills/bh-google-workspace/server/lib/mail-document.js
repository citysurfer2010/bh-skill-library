'use strict';
/** A Gmail message (format=full) as one HTML page for the PDF of the mail: head (from, to, date, subject, attachments) and text. */
const { listAttachments, isUnnamedAttachment } = require('./gmail-helpers.js');
const { cleanHtml, escape, MAX_TEXT } = require('./mail-html.js');

const PICTURE = /^image\/(png|jpe?g|gif)$/i;
const MAX_PICTURE = 2_000_000;
const MAX_PICTURES = 5_000_000;
const MAX_PICTURE_COUNT = 20;
const P = 'margin:0 0 6pt 0;font-family:Arial,sans-serif;font-size:10pt';

const headerOf = (part, name) => (part?.headers || []).find((h) => h.name.toLowerCase() === name)?.value || '';

/** The body parts to show (of alternatives the HTML one), forwarded mails included, attachments not. */
function bodyParts(part) {
  if (!part) return [];
  const mime = String(part.mimeType || '').toLowerCase();
  if (mime.startsWith('multipart/') || mime === 'message/rfc822') {
    const found = (part.parts || []).map(bodyParts);
    if (mime !== 'multipart/alternative') return found.flat();
    return [...found].reverse().find((f) => f.some((p) => p.mimeType === 'text/html')) || [...found].reverse().find((f) => f.length) || [];
  }
  return !part.filename && !isUnnamedAttachment(part) && (mime === 'text/plain' || mime === 'text/html') ? [{ ...part, mimeType: mime }] : [];
}
/** Embedded pictures by their Content-ID */
function pictures(part, out = new Map()) {
  const id = headerOf(part, 'content-id').replace(/^<|>$/g, '').trim();
  if (id && PICTURE.test(part.mimeType || '')) out.set(id, part);
  for (const p of part?.parts || []) pictures(p, out);
  return out;
}

/** UTF-8 first, else the charset the part names (older German mail programs send Windows-1252). */
function decode(buf, part) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* another charset */ }
  const charset = /charset="?([\w-]+)/i.exec(headerOf(part, 'content-type'))?.[1];
  try { return new TextDecoder(charset && !/^utf-?8$/i.test(charset) ? charset : 'windows-1252').decode(buf); } catch { return buf.toString('latin1'); }
}
const plainHtml = (t) => t.split(/\r?\n\s*\r?\n/).map((block) => `<p style="${P}">${escape(block).split(/\r?\n/).join('<br>')}</p>`).join('');

function when(msg, header) {
  const d = new Date(header('date') || Number(msg.internalDate) || NaN);
  return Number.isNaN(d.getTime()) ? header('date') : new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

/** → { html, filename, truncated }; bytesOf(part) gives the bytes of a part (Gmail keeps large ones as attachments). */
async function mailDocument(msg, bytesOf, { images = true } = {}) {
  const header = (n) => headerOf(msg.payload, n);
  const bodies = []; let rest = MAX_TEXT; let truncated = false; let skipped = 0;
  const embedded = new Map(); let count = 0; let total = 0;
  const known = pictures(msg.payload);
  for (const part of bodyParts(msg.payload)) {
    if (rest <= 0) { truncated = true; break; }
    const source = decode(await bytesOf(part), part);
    if (part.mimeType === 'text/plain') {
      truncated ||= source.length > rest; bodies.push(plainHtml(source.slice(0, rest))); rest -= source.length; continue;
    }
    if (images) for (const [, cid] of source.matchAll(/["'= ]cid:([^"'\s>]+)/gi)) {
      const p = known.get(cid);
      if (!p || embedded.has(cid) || count >= MAX_PICTURE_COUNT || (p.body?.size || 0) > MAX_PICTURE || total + (p.body?.size || 0) > MAX_PICTURES) continue;
      const bytes = await bytesOf(p).catch(() => null);
      if (bytes?.length) { embedded.set(cid, `data:${p.mimeType};base64,${bytes.toString('base64')}`); count++; total += bytes.length; }
    }
    const clean = cleanHtml(source, (src) => {
      if (!images) return null;
      if (/^cid:/i.test(src)) return embedded.get(src.slice(4)) || null;
      if (!/^data:image\/(png|jpe?g|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(src) || count >= MAX_PICTURE_COUNT || src.length > MAX_PICTURE || total + src.length > MAX_PICTURES) return null;
      count++; total += src.length; return src;
    });
    bodies.push(clean.html); rest -= clean.html.replace(/<[^>]*>/g, '').length; truncated ||= clean.truncated; skipped += clean.skippedImages;
  }
  const attachments = listAttachments(msg.payload);
  const row = (label, value) => (value ? `<p style="${P}"><b>${label}:</b> ${escape(value)}</p>` : '');
  const note = (t) => `<p style="${P};color:#a00"><b>Hinweis:</b> ${t}</p>`;
  const subject = header('subject').replace(/\s+/g, ' ').trim();
  const html = `<html><head><meta charset="utf-8"></head><body>
${row('Von', header('from'))}${row('An', header('to'))}${row('Cc', header('cc'))}${row('Datum', when(msg, header))}${row('Betreff', subject || '(kein Betreff)')}
${attachments.length ? `<p style="${P}"><b>Anhänge:</b></p><ul>${attachments.map((a) => `<li style="${P}">${escape(a.filename)} (${Math.max(1, Math.round(a.size / 1024))} KB)</li>`).join('')}</ul>` : ''}
${truncated ? note('Die Nachricht ist sehr lang und wurde gekürzt. Vollständig steht sie nur in Gmail.') : ''}
<hr>
${bodies.join('<hr>') || `<p style="${P}">(kein Text)</p>`}
${truncated ? note('Hier endet der gekürzte Text.') : ''}${skipped ? note(`${skipped} Bild(er) aus dem Netz oder in nicht unterstützter Form wurden nicht geladen.`) : ''}
</body></html>`;
  const name = subject.normalize('NFC').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'E-Mail';
  return { html, filename: `${name}.pdf`, truncated };
}

module.exports = { mailDocument, bodyParts };
