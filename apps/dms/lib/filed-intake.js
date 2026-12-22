'use strict';
/**
 * Outgoing post of another app (BH Versand, 26.12.13): a finished PDF with finished details, filed as it is. No model reads it, nothing
 * goes to finance, it never passes the inbox. Idempotent by `key` (source_ref): the same key, or the same file again, answers with the
 * document that is there. A placeholder row comes first, so a lost answer of Drive does not upload twice.
 */
const crypto = require('crypto');
const documents = require('./documents');
const categories = require('./categories');
const docTypes = require('./doc-types');
const links = require('./links');
const filing = require('./filing');
const propertyFolders = require('./property-folders');
const intake = require('./intake');
const gateway = require('./gateway');
const transfer = require('./drive-transfer');
const kinds = require('./file-kinds');

const MAX_BYTES = 8 * 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const flights = new Map(); // `${email}:${key}`: two equal calls at once make one document
const answer = (d, duplicate) => ({ number: d.number, duplicate });

function check(body) {
  const key = String(body.key || '');
  if (!/^[\w:.-]{8,120}$/.test(key)) throw fail('key fehlt oder ungültig');
  const bytes = Buffer.from(String(body.base64 || ''), 'base64');
  const kind = bytes.length ? kinds.sniff(bytes) : null;
  if (kind?.mime !== 'application/pdf') throw fail('Nur PDF', 415);
  if (bytes.length > MAX_BYTES) throw fail('Die Datei ist größer als 8 MB', 413);
  if (!String(body.title || '').trim()) throw fail('title fehlt');
  const date = String(body.doc_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('doc_date als JJJJ-MM-TT');
  return { key, bytes, date, name: `${date.slice(2).replace(/-/g, '')}_${kinds.cleanName(body.file_name || body.title, kind)}` };
}

/** A file of an earlier try that arrived although the answer got lost: same name, nobody's document yet. */
async function arrived(email, folderId, name) {
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId, pageSize: 200, format: 'json' }));
  return (list.files || []).find((f) => f.name === name && !documents.byDrive(f.id)) || null;
}

// boundaries that know every letter: with \b the „se“ of „Böse“ would be a legal form
const LEGAL = String.raw`(?<![\p{L}\d])(?:(?:gbr|gmbh|mbh|ug|ag|kg|kgaa|ohg|eg|se|co|ltd|partg|haftungsbeschränkt)(?![\p{L}\d])|e\.\s?v\.)`;
const TITLE = /(?<![\p{L}\d])(?:(?:herrn?|frau|familie|eheleute)(?![\p{L}\d])|(?:dr|prof)\.)/giu;
const PARTICLE = /^(von|van|de|der|den|zu|zum|zur|vom)$/i;
const JOINT = /,|&|\+|\/|(?<![\p{L}\d])und(?![\p{L}\d])/iu;
const words = (s) => s.replace(TITLE, ' ').split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w));
/** The last word, with the particles before it: „von Muster“ */
function surname(name) { let i = name.length - 1; while (i > 0 && PARTICLE.test(name[i - 1])) i -= 1; return name.slice(i).join(' '); }
/** Every family name of one or more people. A lone first name before a full name shares its surname: „Erika & Max Muster“. */
function familyNames(full) {
  const people = full.replace(/\([^)]*\)/g, ' ').split(JOINT).map(words).filter((p) => p.length);
  const named = people.filter((p, i) => p.length > 1 || !people.slice(i + 1).some((later) => later.length > 1));
  return [...new Set(named.map(surname))].join(' ');
}
/** The name for the tenancy folder: from the one handed over, else from the recipient; a company without its legal form, people by their family names. */
function tenantName(given, recipient) {
  const handed = String(given || '').trim();
  if (handed) return (JOINT.test(handed) && !new RegExp(LEGAL, 'iu').test(handed) ? familyNames(handed) : handed).slice(0, 80);
  const full = String(recipient || '');
  const first = full.split(',')[0];
  if (!new RegExp(LEGAL, 'iu').test(first)) return familyNames(full);
  return words(first.replace(new RegExp(LEGAL, 'giu'), ' ').replace(/[()&]/g, ' ')).join(' ');
}

/** Filed, and Drive still has it in that folder (it may have been moved by hand). */
async function liesThere(email, d) {
  if (d.status !== 'filed' || !d.folder_id) return false;
  try {
    const file = JSON.parse(await gateway.callTool(email, 'google_drive_get_file_metadata', { fileId: d.drive_id, format: 'json' }));
    return !!file.parents?.includes(d.folder_id);
  } catch { return false; }
}

/** Where the type belongs; without a fitting property folder into „DMS Ablage/<category>/<type>/<year>“. */
async function place(user, d, body) {
  const email = user.email;
  // A proof of dispatch lies beside the document it belongs to.
  const beside = body.beside && documents.get(String(body.beside), user);
  if (beside && await liesThere(email, beside)) return { id: beside.folder_id, path: beside.folder_path };
  const w = intake.watchOf(email) || {};
  // An operating cost statement we send is the tenant's (06_Vermietung, in their folder), not the owner's Hausgeld.
  const tenant = d.doc_type === 'operating_costs' ? tenantName(body.tenant, body.recipient?.name) : '';
  const look = () => (tenant ? propertyFolders.find(email, { property: filing.placeOf(d), kind: 'mieter', tenant, sub: 'nebenkosten', year: filing.yearOf(d) }) : filing.target(email, w, d));
  const found = d.main_cat === 'immobilien' ? await look().catch((e) => ({ problem: e.message })) : null;
  if (found && !found.problem) return found;
  const names = [categories.labelOf(d.main_cat), docTypes.labelOf(d.main_cat, d.doc_type) || 'Ohne Art', filing.yearOf(d)];
  const id = await filing.ensure(email, w.archive_id || 'root', w.archive_id ? names : [filing.ARCHIVE, ...names], w.archive_id ? 'A' : 'R');
  return { id, path: [filing.ARCHIVE, ...names].join(' / ') };
}

async function file(user, body) {
  const { key, bytes, date, name } = check(body);
  const email = user.email;
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const known = documents.bySourceRef(key, email);
  if (known && !documents.isPending(known)) return answer(known, true);
  const same = documents.byHash(hash, email);
  if (same && !documents.isPending(same)) return answer(same, true); // the file is in the DMS already: only linked
  const recipient = body.recipient || {};
  const details = {
    title: String(body.title).trim().slice(0, 200), title_manual: 1, file_name_manual: 1, doc_date: date, direction: 'out',
    main_cat: categories.exists(body.main_cat) ? body.main_cat : 'sonstiges_main', period_from: body.period_from || null, period_to: body.period_to || null, sender_name: String(recipient.name || ''),
    ...(/^C\d{6}$/.test(recipient.contact || '') ? { sender_contact: recipient.contact } : {}),
    gross_cents: Number.isInteger(body.amount_cents) ? Math.abs(body.amount_cents) : null, summary: String(body.summary || ''),
  };
  details.doc_type = docTypes.valid(details.main_cat, body.doc_type) ? body.doc_type : '';
  const row = known ? documents.update(known.id, details) : documents.create({
    ...details, drive_id: `pending:${key}`, file_name: name, mime: 'application/pdf', size_bytes: bytes.length, content_hash: hash, origin_key: hash.slice(0, 16),
    source_ref: key, channel: 'app', status: 'error', problem: 'Noch nicht abgelegt', finance_sent: 1,
  }, email);
  if (details.sender_contact) links.add(row.id, { kind: 'contact', ref: details.sender_contact, label: details.sender_name });
  if (body.unit?.ref) links.add(row.id, { kind: 'unit', ref: body.unit.ref, label: body.unit.label || '' });
  const target = await place(user, documents.get(row.id), body);
  const up = (known && await arrived(email, target.id, name)) || await transfer.put(email, { bytes, name, parentId: target.id, mime: 'application/pdf' });
  documents.update(row.id, { drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, status: 'filed', problem: '', folder_id: target.id, folder_path: target.path });
  return answer(documents.get(row.id), false);
}

function ingest(user, body) {
  const id = `${user.email}:${body?.key}`;
  if (!flights.has(id)) flights.set(id, file(user, body || {}).finally(() => flights.delete(id)));
  return flights.get(id);
}

module.exports = { ingest };
