'use strict';
/** Looking at a file before it goes out: opens an attachment of a mail card in a new tab (Matti 18.12.2026). Reading only. */
const gateway = require('./gateway');
const store = require('./store');
const { keyOf } = require('./mail-card');

// Shown in the browser; everything else is downloaded, because a page from our own address could run scripts.
const INLINE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const DRIVE_ID = /^[\w-]{10,}$/;

/** → { name, mime, data } | { url } | null */
async function open(card, email, key) {
  if (key.startsWith('f:')) {
    const f = store.cardFiles(card.id).find((x) => `f:${x.id}` === key); const data = f && store.cardFileData(card.id, f.id);
    return data ? { name: f.name, mime: f.mime, data } : null;
  }
  const list = card.mail && Array.isArray(card.args.attachments) ? card.args.attachments : [];
  const a = list.find((x, i) => keyOf(x, i) === key);
  if (!a || !DRIVE_ID.test(String(a.driveFileId || ''))) return null;
  try {
    const f = JSON.parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId: a.driveFileId }));
    if (f.base64) return { name: f.filename || a.filename || 'Datei.pdf', mime: 'application/pdf', data: Buffer.from(f.base64, 'base64') };
  } catch { /* not a PDF or not readable here: Drive shows it itself */ }
  return { url: `https://drive.google.com/file/d/${a.driveFileId}/view` };
}

function send(res, f) {
  if (!f) return res.status(404).type('text/plain').send('Diese Datei ist nicht mehr vorhanden.');
  if (f.url) return res.redirect(302, f.url);
  const inline = INLINE.has(f.mime);
  res.set({ 'content-type': inline ? f.mime : 'application/octet-stream', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}` });
  return res.end(f.data);
}

module.exports = { open, send };
