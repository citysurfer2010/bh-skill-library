'use strict';
/**
 * Documents of the DMS (21.12.2026, docs/METADATA.md): number D + 6 digits, the file stays in Google Drive (link, preview), here the
 * metadata like in d.velop: main category + document type (doc-types.js), title by rule (title.js), references (links.js: flat,
 * contract V000001, contact C000001, payment), sender (contact C000001), direction, period, tax year and use, retention, confidentiality,
 * amounts (net, tax, gross, labour share for § 35a), dates, content hash, channel and size.
 */
const { getDb, nowIso } = require('./db');
const categories = require('./categories');
const docTypes = require('./doc-types');
const links = require('./links');
const { title } = require('./title');
const { row, canSee, CHANNELS, DIRECTIONS, TAX_USES } = require('./doc-row');
const query = require('./documents-query');

const TEXT = { title: 200, subject: 160, summary: 1000, sender_name: 160, sender_iban: 34, invoice_no: 80, contract_no: 80, doc_type: 40, currency: 3, problem: 500 };
const CENTS = ['net_cents', 'tax_cents', 'gross_cents', 'labor_cents'];
const DATES = ['doc_date', 'due_on', 'period_from', 'period_to'];
const TITLE_KEYS = ['doc_type', 'main_cat', 'subject', 'invoice_no', 'contract_no', 'sender_name', 'period_from', 'period_to', 'tax_year'];
const COPY = ['status', 'finance_sent', 'finance_tries', 'drive_id', 'drive_url', 'original_id', 'file_name', 'mime', 'folder_id', 'folder_path', 'text_excerpt', 'channel', 'source_ref', 'pages', 'plan_name', 'plan_path', 'plan_problem', 'content_hash', 'title_manual', 'file_name_manual', 'mail_url', 'mail_subject', 'mail_from', 'mail_id', 'mail_part', 'mail_payment', 'mail_own_scan', 'origin_key'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const numberOf = (id) => `D${String(id).padStart(6, '0')}`;

/** input → validated columns; `current` = the stored document on update (category and type are checked together) */
function fields(input, current = {}) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (input.sender_contact !== undefined) { out.sender_contact = String(input.sender_contact || '').trim(); if (out.sender_contact && !/^C\d{6}$/.test(out.sender_contact)) throw fail('Absender: Kontaktnummer C000000'); }
  for (const k of CENTS) if (input[k] !== undefined) {
    const v = input[k] === '' || input[k] === null ? null : Number(input[k]);
    if (v !== null && !Number.isInteger(v)) throw fail('Beträge in Cent'); out[k] = v;
  }
  if (input.tax_rate !== undefined) { const v = input.tax_rate === '' || input.tax_rate === null ? null : Number(input.tax_rate); if (v !== null && !(v >= 0 && v <= 100)) throw fail('Steuersatz 0 bis 100'); out.tax_rate = v; }
  for (const k of DATES) if (input[k] !== undefined) { const v = input[k] || null; if (v && !DATE.test(v)) throw fail('Datum im Format JJJJ-MM-TT'); out[k] = v; }
  if (input.main_cat !== undefined) { const v = input.main_cat || null; if (v && !categories.exists(v)) throw fail('Hauptkategorie unbekannt'); out.main_cat = v; }
  if (input.direction !== undefined) { out.direction = input.direction || 'in'; if (!DIRECTIONS[out.direction]) throw fail('Richtung: in, out oder internal'); }
  if (input.tax_use !== undefined) { out.tax_use = input.tax_use || ''; if (out.tax_use && !TAX_USES[out.tax_use]) throw fail('Unbekannte Steuerverwendung'); }
  if (input.tax_year !== undefined) { const v = input.tax_year === '' || input.tax_year == null ? null : Number(input.tax_year); if (v !== null && !(Number.isInteger(v) && v >= 1990 && v <= 2100)) throw fail('Steuerjahr vierstellig'); out.tax_year = v; }
  if (input.confidential !== undefined) out.confidential = input.confidential === true || input.confidential === 1 || input.confidential === '1' ? 1 : 0;
  if (input.uncertain !== undefined) out.uncertain = JSON.stringify(input.uncertain || []);
  for (const k of COPY) if (input[k] !== undefined) out[k] = input[k];
  if (input.parent_id !== undefined) out.parent_id = input.parent_id == null ? null : Number(input.parent_id);
  if (input.size_bytes !== undefined) out.size_bytes = input.size_bytes == null ? null : Number(input.size_bytes);
  if (out.channel && !CHANNELS[out.channel]) throw fail('Unbekannter Eingangskanal');
  const merged = { ...current, ...out };
  if (merged.doc_type && !docTypes.valid(merged.main_cat, merged.doc_type)) {
    if (input.doc_type !== undefined) throw fail('Dokumentart passt nicht zur Kategorie');
    if (input.main_cat !== undefined && out.main_cat !== current.main_cat) out.doc_type = ''; // the category changed: the type of the old one is void
    // otherwise a side change leaves the type as it is
  }
  return out;
}

function create(input, owner) {
  if (!input.drive_id) throw fail('Drive-Datei fehlt');
  const at = nowIso(); const f = { ...fields(input), owner, received_at: input.received_at || at, created_at: at, updated_at: at, manual: '[]' };
  if (f.confidential === undefined && f.doc_type) f.confidential = docTypes.get(f.main_cat, f.doc_type)?.confidential_default || 0;
  f.keep_until = docTypes.keepUntil({ ...f, tax_year: f.tax_year }); // before the insert: no document yet to read
  const keys = Object.keys(f); const db = getDb();
  const id = Number(db.prepare(`INSERT INTO documents (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => f[k])).lastInsertRowid);
  db.prepare('UPDATE documents SET number = ? WHERE id = ?').run(numberOf(id), id);
  if (f.tax_year) links.setTaxYear(id, f.tax_year);
  if (!f.title) retitle(id);
  return get(id);
}

function update(ref, input, viewer) {
  const d = get(ref, viewer); if (!d) throw fail('Dokument nicht gefunden', 404);
  const f = fields(input, d);
  // a person changing the type keeps the preset of confidentiality in step as long as they did not set it themselves
  if (f.doc_type && f.doc_type !== d.doc_type && input.confidential === undefined && f.confidential === undefined) { // not when the type is only emptied
    const was = docTypes.get(d.main_cat, d.doc_type)?.confidential_default || 0;
    if (Number(d.confidential) === was) f.confidential = docTypes.get(f.main_cat ?? d.main_cat, f.doc_type)?.confidential_default || 0;
  }
  // A field set by a person is no longer uncertain.
  if (input.uncertain === undefined) f.uncertain = JSON.stringify(d.uncertain.filter((k) => !(k in input)));
  if (input.title !== undefined) f.title_manual = f.title ? 1 : 0; // an empty title hands it back to the rule
  const next = { ...d, ...f }; f.keep_until = docTypes.keepUntil(next);
  const keys = Object.keys(f);
  getDb().prepare(`UPDATE documents SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), nowIso(), d.id);
  if (f.tax_year !== undefined) links.setTaxYear(d.id, f.tax_year);
  if ((input.title === undefined || !f.title) && TITLE_KEYS.concat('title').some((k) => k in f && f[k] !== d[k])) retitle(d.id); // only a changed building block composes it again
  return get(d.id, viewer);
}

/** Compose the title again from the building blocks (not for a title a person wrote). */
function retitle(id) {
  const d = get(id); if (!d || d.title_manual) return d;
  const t = title(d);
  if (t !== d.title) getDb().prepare('UPDATE documents SET title = ?, updated_at = ? WHERE id = ?').run(t, nowIso(), d.id);
  return d;
}
/** A reference of a document; a flat or building of a package passes on to its extracts. viewer = who asks. */
function addLink(ref, link, viewer) {
  const d = get(ref, viewer); if (!d) throw fail('Dokument nicht gefunden', 404);
  if (link.kind === 'tax_year') return update(d.id, { tax_year: links.check('tax_year', link.ref) }, viewer); // column, link and retention stay one
  links.add(d.id, link);
  const mark = link.kind === 'building' ? 'unit' : link.kind; // a reference a person adds settles the doubt about it
  if (d.uncertain.includes(mark)) getDb().prepare('UPDATE documents SET uncertain = ? WHERE id = ?').run(JSON.stringify(d.uncertain.filter((k) => k !== mark)), d.id);
  if (link.kind === 'unit' || link.kind === 'building') for (const c of getDb().prepare('SELECT id FROM documents WHERE parent_id = ?').all(d.id)) { links.add(c.id, link); retitle(c.id); }
  retitle(d.id); return get(d.id, viewer);
}
function removeLink(ref, kind, linkRef, viewer) {
  const d = get(ref, viewer); if (!d) throw fail('Dokument nicht gefunden', 404);
  if (kind === 'tax_year') return update(d.id, { tax_year: null }, viewer);
  links.remove(d.id, kind, linkRef); retitle(d.id); return get(d.id, viewer);
}
const addHint = (id, text) => {
  const d = row(getDb().prepare('SELECT hints FROM documents WHERE id = ?').get(id)); if (!d || d.hints.includes(text)) return;
  getDb().prepare('UPDATE documents SET hints = ? WHERE id = ?').run(JSON.stringify([...d.hints, text]), id);
};

/** What a person set by hand: null for a row from before this was recorded (it stays unknown then) */
const manualOf = (id) => { const r = getDb().prepare('SELECT manual FROM documents WHERE id = ?').get(id); return r?.manual ? JSON.parse(r.manual) : null; };
function markManual(id, keys) {
  const was = manualOf(id);
  if (was) getDb().prepare('UPDATE documents SET manual = ? WHERE id = ?').run(JSON.stringify([...new Set([...was, ...keys])]), id);
}
const dropHints = (id, gone) => {
  const d = row(getDb().prepare('SELECT hints FROM documents WHERE id = ?').get(id));
  if (d) getDb().prepare('UPDATE documents SET hints = ? WHERE id = ?').run(JSON.stringify(d.hints.filter((h) => !gone(h))), id);
};
/** The row of a file that turned out to be several documents when it was read again: its parts replace it (the file stays in Drive) */
const discard = (id) => getDb().prepare('DELETE FROM documents WHERE id = ?').run(id);

/** ref = D000001 or id; viewer = who asks (confidential ones stay hidden from others), none = the system */
function get(ref, viewer) {
  const s = String(ref || '').toUpperCase(); const db = getDb();
  const d = row(/^D\d{6}$/.test(s) ? db.prepare('SELECT * FROM documents WHERE number = ?').get(s) : db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(s)));
  if (!d || !canSee(d, viewer)) return null;
  d.links = links.list(d.id);
  // the package it was taken from, the parts taken from it
  d.parent = d.parent_id ? db.prepare('SELECT number, title, file_name, confidential, owner FROM documents WHERE id = ?').get(d.parent_id) || null : null;
  if (d.parent && !canSee(d.parent, viewer)) d.parent = null;
  d.children = db.prepare('SELECT number, title, file_name, pages, main_cat, doc_type, confidential, owner FROM documents WHERE parent_id = ? ORDER BY id').all(d.id).filter((c) => canSee(c, viewer))
    .map(({ confidential, owner, ...c }) => ({ ...c, type_label: docTypes.labelOf(c.main_cat, c.doc_type) }));
  if (d.parent) { delete d.parent.confidential; delete d.parent.owner; }
  return d;
}

/** A file that could not be read: its row goes to „error“ and counts a try (made on the spot when there is none yet) */
function markError(owner, f, message, extra = {}) {
  const d = byDrive(f.id) || create({ drive_id: f.id, file_name: f.name, channel: 'drive_inbox', ...extra }, owner);
  getDb().prepare("UPDATE documents SET status = 'error', problem = ?, tries = tries + 1 WHERE id = ?").run(String(message).slice(0, 500), d.id);
  return d;
}
/** The error row of a file that turned out to be split into parts: it is no document, it goes */
const discardError = (driveId) => getDb().prepare("DELETE FROM documents WHERE drive_id = ? AND status = 'error' AND main_cat IS NULL AND text_excerpt = ''").run(String(driveId));
const byDrive = (driveId) => row(getDb().prepare('SELECT * FROM documents WHERE drive_id = ? OR original_id = ?').get(String(driveId), String(driveId)));
/** The document of this owner that has the file; two people filing the same file each get their own */
const byHash = (hash, owner) => (hash ? row(getDb().prepare("SELECT * FROM documents WHERE content_hash = ? AND content_hash <> '' AND owner = ? ORDER BY id LIMIT 1").get(String(hash), String(owner))) : null);
/** Any document of this owner made from the file with this content key (16 hex of its sha256): the file itself or a part of it, the original row may be gone (split) */
const byOriginKey = (owner, key) => (/^[0-9a-f]{16}$/.test(String(key)) ? row(getDb().prepare("SELECT * FROM documents WHERE owner = ? AND origin_key = ? ORDER BY id LIMIT 1").get(String(owner), String(key))) : null);
/** A row of a file that is gone and never got read: error (or given up), no category, no text, no part of a split, not waiting for a file, not a mail document.
 *  The same file put in again (new Drive id) takes this row over instead of being a duplicate of an empty shell. */
const HUSK = " status IN ('error', 'review') AND main_cat IS NULL AND text_excerpt = '' AND mail_id = '' AND drive_id NOT LIKE 'pending:%' AND COALESCE(source_ref, '') NOT LIKE 'split:%' AND problem NOT IN ('Noch nicht hochgeladen', 'Noch nicht gelesen')";
const huskOf = (owner, hash, key) => row(getDb().prepare(`SELECT * FROM documents WHERE owner = ? AND (content_hash = ? OR origin_key = ?) AND content_hash <> '' AND${HUSK} ORDER BY id LIMIT 1`).get(String(owner), String(hash), String(key)));
/** put the row on the new file / state and count the tries from zero */
function takeOver(id, input) { const d = update(id, input); getDb().prepare('UPDATE documents SET tries = 0 WHERE id = ?').run(id); return get(d.id); }
const bySourcePrefix = (prefix) => getDb().prepare('SELECT * FROM documents WHERE substr(source_ref, 1, length(?)) = ? ORDER BY id').all(String(prefix), String(prefix)).map(row);
const bySourceRef = (ref, owner) => row(getDb().prepare('SELECT * FROM documents WHERE source_ref = ? AND owner = ? ORDER BY id LIMIT 1').get(String(ref), String(owner)));
/** The document of this owner made from this mail attachment (ref = its source_ref): the document itself or a part of it */
const byMailPart = (ref, owner) => row(getDb().prepare('SELECT * FROM documents WHERE owner = ? AND (source_ref = ? OR mail_part = ?) ORDER BY id LIMIT 1').get(String(owner), String(ref), String(ref)));
/** A mail attachment whose file is not (known to be) in Drive yet: drive_id is „pending:<source_ref>“ and means just that */
const isPending = (d) => !!d && String(d.drive_id).startsWith('pending:');
/** Any document of this owner that came by mail with this content key (a real one or a placeholder) */
const byContentKey = (owner, key) => row(getDb().prepare("SELECT * FROM documents WHERE owner = ? AND mail_id <> '' AND substr(mail_part, -16) = ? ORDER BY id LIMIT 1").get(String(owner), String(key)));
/** The oldest placeholder of this owner (mail attachment or upload: drive_id „pending:<ref>“, the ref ends in the 16 hex content key) for a file named „<key>_…“ in a drop folder */
const KIND_SQL = { mail: " AND mail_id <> ''", upload: " AND mail_id = '' AND channel = 'upload'", '': '' };
/** kind = 'mail' | 'upload': the drop folder the file lies in only takes its own placeholders; without kind (the inbox itself) a mail placeholder wins over an upload one */
const pendingByKey = (owner, key, kind = '') => row(getDb().prepare(`SELECT * FROM documents WHERE owner = ? AND drive_id LIKE 'pending:%' AND substr(drive_id, -16) = ?${KIND_SQL[kind] ?? ''} ORDER BY (mail_id <> '') DESC, id LIMIT 1`).get(String(owner), String(key)));

module.exports = { create, update, get, retitle, addLink, removeLink, addHint, markError, discardError, byDrive, byHash, bySourceRef, byMailPart, isPending, byContentKey, byOriginKey, huskOf, takeOver, pendingByKey, bySourcePrefix, list: query.list, properties: query.properties, recent: query.recent, numberOf, CHANNELS, DIRECTIONS, TAX_USES, fields, manualOf, markManual, dropHints, discard };
