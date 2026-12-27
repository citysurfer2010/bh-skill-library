'use strict';
/**
 * Where a document goes and what it is called (21.12.2026), computed from category + document type + reference (+ year).
 * Property documents into the property folder (property-folders.js: the flat or building link names it, the type picks the folder),
 * everything else into „DMS Ablage/<Hauptkategorie>/<Dokumentart>/<Jahr>“ in the person's Drive. The file name comes from a template; the start value is
 * the rule of BUSINESS_LOGIC.md: JJMMTT_Absender_Art Nummer_Objekt.pdf (date of the document).
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const categories = require('./categories');
const docTypes = require('./doc-types');
const propertyFolders = require('./property-folders');
const templates = require('./templates');
const nameTemplates = require('./name-templates');

const ARCHIVE = 'DMS Ablage';
const clean = (s) => templates.safe(s);

/** The flat or building a document is about (first link), as text for names and for finding the property folder */
const placeOf = (d) => ((d.links || []).find((l) => l.kind === 'unit' && l.label) || (d.links || []).find((l) => l.kind === 'building' && l.label))?.label || '';
/** The folder year: a yearly statement belongs to the year its period ends, whatever tax year or date it carries */
const yearOf = (d) => String((docTypes.get(d.main_cat, d.doc_type)?.period_kind === 'year' && d.period_to?.slice(0, 4)) || d.tax_year || (d.doc_date || d.received_at || '').slice(0, 4));

/** From the file template of the document's level (lib/name-templates.js): Drive-safe, at most 150 characters before the extension */
const fileName = (d, ext = 'pdf') => `${nameTemplates.renderFile(d)}.${ext}`;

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

/** Who may be the tenant: the linked contacts, then the sender. Whoever has no tenancy folder in this flat (the landlord too) is passed over. */
const tenantsOf = (d) => [...new Set([...(d.links || []).filter((l) => l.kind === 'contact').map((l) => l.label), d.sender_name].map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 4);

/** → { id, path } | { problem } */
async function target(email, watch, d, { dry = false } = {}) {
  if (!d.main_cat) return { problem: 'Kategorie fehlt' };
  const year = yearOf(d);
  if (d.main_cat === 'immobilien') {
    if (propertyFolders.TENANT_SUB[d.doc_type]) return propertyFolders.findTenancy(email, { property: placeOf(d), docType: d.doc_type, year, names: tenantsOf(d) });
    return propertyFolders.find(email, { property: placeOf(d), kind: propertyFolders.kindOf(d.doc_type), year });
  }
  const names = [categories.labelOf(d.main_cat), clean(docTypes.labelOf(d.main_cat, d.doc_type)) || 'Ohne Art', year];
  if (dry) return { id: null, path: [ARCHIVE, ...names].join(' / ') }; // folders are made only when it is carried out
  const id = await ensure(email, watch.archive_id || 'root', watch.archive_id ? names : [ARCHIVE, ...names], watch.archive_id ? 'A' : 'R');
  return { id, path: [ARCHIVE, ...names].join(' / ') };
}

/** a name with another extension: „scan.jpg“ → „scan.pdf“ */
const withExt = (name, ext) => `${String(name).replace(/\.[A-Za-z0-9]{1,5}$/, '')}.${ext}`;

module.exports = { yearOf, fileName, withExt, target, ensure, placeOf, ARCHIVE };
