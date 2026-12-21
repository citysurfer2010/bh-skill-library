'use strict';
/**
 * Where a document goes and what it is called (21.12.2026), computed from category + document type + reference (+ year).
 * Property documents into the property folder (property-folders.js: the flat or building link names it, the type picks the folder),
 * everything else into „DMS Ablage/<Hauptkategorie>/<Dokumentart>/<Jahr>“ in the person's Drive. File name as in BUSINESS_LOGIC.md:
 * JJMMTT_Absender_Art Nummer_Objekt.pdf (date of the document), paid invoices get „_Paid“ elsewhere.
 * (A later task moves these filing rules into the Google skill.)
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const categories = require('./categories');
const docTypes = require('./doc-types');
const propertyFolders = require('./property-folders');

const ARCHIVE = 'DMS Ablage';
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The flat or building a document is about (first link), as text for names and for finding the property folder */
const placeOf = (d) => ((d.links || []).find((l) => l.kind === 'unit' && l.label) || (d.links || []).find((l) => l.kind === 'building' && l.label))?.label || '';
const yearOf = (d) => String(d.tax_year || (d.doc_date || d.received_at || '').slice(0, 4));

function fileName(d, ext = 'pdf') {
  const day = (d.doc_date || String(d.received_at || '').slice(0, 10) || '').replace(/-/g, '').slice(2);
  const what = clean([docTypes.labelOf(d.main_cat, d.doc_type), d.invoice_no].filter(Boolean).join(' ')) || clean(d.title);
  const parts = [day, clean(d.sender_name).slice(0, 60), what.slice(0, 60), clean(placeOf(d)).slice(0, 80)].filter(Boolean);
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
  const year = yearOf(d);
  if (d.main_cat === 'immobilien') {
    const roots = JSON.parse(watch.property_roots || '[]');
    return propertyFolders.find(email, roots, { property: placeOf(d), kind: propertyFolders.kindOf(d.doc_type), year });
  }
  const names = [categories.labelOf(d.main_cat), clean(docTypes.labelOf(d.main_cat, d.doc_type)) || 'Ohne Art', year];
  if (dry) return { id: null, path: [ARCHIVE, ...names].join(' / ') }; // folders are made only when it is carried out
  const id = await ensure(email, watch.archive_id || 'root', watch.archive_id ? names : [ARCHIVE, ...names], watch.archive_id ? 'A' : 'R');
  return { id, path: [ARCHIVE, ...names].join(' / ') };
}

module.exports = { fileName, target, ensure, placeOf, ARCHIVE };
