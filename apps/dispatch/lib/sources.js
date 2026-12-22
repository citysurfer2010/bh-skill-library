'use strict';
/**
 * Where the PDFs and recipient data of a new shipment come from: base64, a file in Drive, or a document of the DMS
 * (then it is only linked, never filed again); a contact number fills the missing fields of a recipient.
 */
const { fail } = require('./errors');
const files = require('./files');
const gateway = require('./gateway');
const apps = require('./apps');

async function fromDrive(email, fileId) {
  let out;
  try { out = JSON.parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId, length: 6 * 1024 * 1024 })); } catch (e) { throw fail(`Die Datei aus Drive ließ sich nicht laden: ${e.message}`.slice(0, 300), 502); }
  if (out.size > files.MAX_FILE) throw fail('Die Datei ist größer als 4 MB', 413);
  return { name: out.filename, bytes: Buffer.from(out.base64, 'base64') };
}

async function source(a, user) {
  if (a?.base64) return { name: a.name, bytes: Buffer.from(String(a.base64), 'base64'), document_ref: '' };
  if (a?.drive_file_id) { const f = await fromDrive(user.email, String(a.drive_file_id)); return { name: a.name || f.name, bytes: f.bytes, document_ref: '' }; }
  if (a?.document) {
    if (!/^D\d{6}$/.test(a.document)) throw fail('Dokument wie D000001');
    const d = await apps.get('dms', `/documents/${a.document}`, user);
    const f = await fromDrive(user.email, d.drive_id);
    return { name: a.name || f.name, bytes: f.bytes, document_ref: a.document };
  }
  throw fail('Anhang: base64, drive_file_id oder document (D000001) angeben');
}

/** → inspected PDFs, the first one is the main document. */
async function sources(list, user) {
  if (!Array.isArray(list) || list.length > files.MAX_COUNT) throw fail(`Anhänge als Liste (höchstens ${files.MAX_COUNT})`);
  const out = [];
  for (const a of list) {
    const s = await source(a, user);
    out.push({ ...(await files.inspect(s.name, s.bytes)), document_ref: s.document_ref });
  }
  if (out.reduce((n, d) => n + d.size, 0) > files.MAX_TOTAL) throw fail('Die PDFs sind zusammen größer als 8 MB', 413);
  return out;
}

async function fillContacts(list, user) {
  const out = [];
  for (const r of list) {
    if (!r?.contact || r.name) { out.push(r || {}); continue; }
    const c = await apps.get('contacts', `/contacts/${encodeURIComponent(r.contact)}`, user);
    out.push({ name: c.name, email: c.email, street: c.street, zip: c.zip, city: c.city, country: c.country, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v)) });
  }
  return out;
}

module.exports = { sources, fillContacts };
