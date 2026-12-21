'use strict';
/**
 * Where a document goes and what it is called (21.12.2026). Property documents into the property folder (property-folders.js),
 * everything else into „DMS Ablage/<Hauptkategorie>/<Jahr>“ in the person's Drive. File name as in BUSINESS_LOGIC.md:
 * JJMMTT_Absender_Art Nummer_Objekt.pdf (date of the document), paid invoices get „_Paid“ elsewhere.
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const categories = require('./categories');
const propertyFolders = require('./property-folders');

const ARCHIVE = 'DMS Ablage';
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();

function fileName(d, ext = 'pdf') {
  const day = (d.doc_date || String(d.received_at || '').slice(0, 10) || '').replace(/-/g, '').slice(2);
  const what = clean([d.doc_type, d.invoice_no].filter(Boolean).join(' ')) || clean(d.title);
  const parts = [day, clean(d.sender_name).slice(0, 60), what.slice(0, 60), clean(d.property).slice(0, 80)].filter(Boolean);
  return `${parts.join('_') || 'Dokument'}.${ext}`.slice(0, 200);
}

/** Folder by path under the person's archive root, made once and remembered. */
async function ensure(email, parentId, names, cachePrefix) {
  let id = parentId; let pathSoFar = cachePrefix;
  for (const name of names) {
    pathSoFar = `${pathSoFar}/${name}`;
    const hit = getDb().prepare('SELECT id FROM folders WHERE user_email = ? AND path = ?').get(email, pathSoFar);
    if (hit) { id = hit.id; continue; }
    const listing = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId: id, format: 'json', pageSize: 200 }));
    const found = (listing.files || []).find((f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name.trim() === name);
    id = found ? found.id : JSON.parse(await gateway.callTool(email, 'google_drive_create_folder', { name, parentId: id, format: 'json' })).id;
    getDb().prepare('INSERT OR REPLACE INTO folders (user_email, path, id) VALUES (?, ?, ?)').run(email, pathSoFar, id);
  }
  return id;
}

/** → { id, path } | { problem } */
async function target(email, watch, d, { dry = false } = {}) {
  if (!d.main_cat) return { problem: 'Kategorie fehlt' };
  const year = (d.doc_date || d.received_at || '').slice(0, 4);
  if (d.main_cat === 'immobilien') {
    const roots = JSON.parse(watch.property_roots || '[]');
    return propertyFolders.find(email, roots, { property: d.property || d.property_label, kind: d.sub_cat || 'sonstiges', year });
  }
  const main = categories.labelOf(d.main_cat);
  if (dry) return { id: null, path: [ARCHIVE, main, year].join(' / ') }; // folders are made only when it is carried out
  const id = await ensure(email, watch.archive_id || 'root', watch.archive_id ? [main, year] : [ARCHIVE, main, year], watch.archive_id ? 'A' : 'R');
  return { id, path: [ARCHIVE, main, year].join(' / ') };
}

module.exports = { fileName, target, ensure, ARCHIVE };
