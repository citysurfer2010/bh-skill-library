'use strict';
/**
 * A changed name template applied to the documents it concerns (docs/METADATA.md): titles (title_manual = 0) and Drive file names of filed
 * documents (file_name_manual = 0, renamed through the gateway tool google_drive_rename_file, never moved). At most 25 documents per call;
 * the caller repeats with `after` = the last id of the answer until `remaining` is 0. A file that cannot be renamed counts as `failed`, the run goes on.
 * Order for a file: check the columns first, then rename in Drive, then write the name to the database (outside the catch: Drive and database never part).
 */
const path = require('path');
const { getDb, nowIso } = require('./db');
const documents = require('./documents');
const filing = require('./filing');
const gateway = require('./gateway');
const nameTemplates = require('./name-templates');
const templates = require('./templates');

const LIMIT = 25;
const COLS = 'id, number, status, owner, drive_id, main_cat, doc_type, title, title_manual, file_name, file_name_manual, subject, sender_name, invoice_no, contract_no, doc_date, received_at, period_from, period_to, tax_year, gross_cents';

/** ids of the documents of a level, after the given id, oldest first */
function idsOf(scope, key, after = 0) {
  nameTemplates.checkLevel(scope, key);
  const [category, type] = String(key).split('/');
  const where = scope === 'default' ? ['1 = 1', []] : scope === 'category' ? ['main_cat = ?', [key]] : ['main_cat = ? AND doc_type = ?', [category, type]];
  return getDb().prepare(`SELECT id FROM documents WHERE ${where[0]} AND id > ? ORDER BY id`).all(...where[1], Number(after) || 0).map((r) => r.id);
}

/** the columns the templates read, with their references, for some ids (two queries, not two per document) */
function load(ids) {
  if (!ids.length) return [];
  const mark = ids.map(() => '?').join(', '); const db = getDb();
  const docs = db.prepare(`SELECT ${COLS} FROM documents WHERE id IN (${mark}) ORDER BY id`).all(...ids).map((d) => ({ ...d, links: [] }));
  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const l of db.prepare(`SELECT document_id, kind, ref, label FROM document_links WHERE document_id IN (${mark}) ORDER BY id`).all(...ids)) byId.get(l.document_id).links.push({ kind: l.kind, ref: l.ref, label: l.label });
  return docs;
}

/** what would change for one document: { title, file } (null = stays) */
function plan(d, names) {
  const composed = names.title(d); const title = !d.title_manual && composed !== d.title ? composed : null;
  let file = null;
  if (!d.file_name_manual && d.status === 'filed' && !documents.isPending(d) && d.drive_id) {
    const name = `${names.file(d)}.${path.extname(d.file_name || '').slice(1) || 'pdf'}`;
    if (name !== d.file_name) file = name;
  }
  return { title, file };
}

function impact(scope, key) {
  const names = nameTemplates.snapshot(); const ids = idsOf(scope, key); let titles = 0; let files = 0;
  for (let i = 0; i < ids.length; i += 500) for (const d of load(ids.slice(i, i + 500))) { const p = plan(d, names); if (p.title) titles += 1; if (p.file) files += 1; }
  return { titles, files };
}

async function apply(scope, key, after = 0) {
  const all = idsOf(scope, key, after); const batch = all.slice(0, LIMIT); const names = nameTemplates.snapshot();
  let changed = 0; let failed = 0; let last = Number(after) || 0;
  for (const d of load(batch)) {
    last = d.id; const p = plan(d, names); let did = false;
    if (p.file) {
      let cols = null;
      try { cols = documents.fields({ file_name: p.file }, d); await gateway.callTool(d.owner, 'google_drive_rename_file', { fileId: d.drive_id, name: p.file }); } catch { failed += 1; cols = null; }
      if (cols) { documents.update(d.id, cols); did = true; } // Drive has the new name: the database follows, an error here is not hidden
    }
    if (p.title) { getDb().prepare('UPDATE documents SET title = ?, updated_at = ? WHERE id = ?').run(p.title, nowIso(), d.id); did = true; }
    if (did) changed += 1;
  }
  return { changed, failed, remaining: all.length - batch.length, last };
}

/** A person typed a file name in the form: Drive-safe, the real extension always kept (a typed one equal to it is dropped), a filed file is renamed in Drive at once;
 *  empty = the template rules again. The columns are checked before Drive is touched. → columns to save */
async function setByHand(d, typed) {
  const ext = path.extname(d.file_name || '') || '.pdf';
  let name = templates.safe(typed).replace(/^[\s.]+/, ''); let manual = 1;
  if (name.toLowerCase().endsWith(ext.toLowerCase())) name = name.slice(0, -ext.length).trim();
  if (!name) { name = filing.fileName(d, ext.slice(1)); manual = 0; } else name = `${[...name].slice(0, 150).join('')}${ext}`;
  const cols = documents.fields({ file_name: name, file_name_manual: manual }, d);
  if (name !== d.file_name && d.status === 'filed' && d.drive_id && !documents.isPending(d)) await gateway.callTool(d.owner, 'google_drive_rename_file', { fileId: d.drive_id, name });
  return cols;
}

module.exports = { impact, apply, plan, load, setByHand, LIMIT };
