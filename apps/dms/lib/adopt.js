'use strict';
/**
 * „Adopt without moving“ (25.12.2026): files that already lie in the right property folder with a good name become documents
 * (metadata, text excerpt, the given flat or building). Drive is only read: never renamed, moved, copied, split or handed to finance.
 * One job per person, file after file, at most one model call per file. The row is „error“ with an empty folder_path while it is
 * made and „filed“ only at the end; a failed file leaves no row (recovery.js removes what a restart cut off).
 */
const gateway = require('./gateway');
const documents = require('./documents');
const extract = require('./extract');
const intake = require('./intake');
const links = require('./links');
const apps = require('./apps');
const propertyFolders = require('./property-folders');
const aiPause = require('./ai-pause');

const FOLDER = 'application/vnd.google-apps.folder';
const MAX_FILES = 200;
const jobs = new Map(); // email → { total, done, adopted, duplicates, known, failed, errors, running }
const job = (email) => jobs.get(email) || null;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const call = async (email, name, args) => JSON.parse(await gateway.callTool(email, name, { ...args, format: 'json' }));

function parseFiles(files) {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw fail(`1 bis ${MAX_FILES} Dateien je Aufruf`);
  return files.map((f) => {
    const id = String(f?.id ?? '').trim(); const path = String(f?.path ?? '').trim();
    if (!/^[\w-]{1,200}$/.test(id) || !path) throw fail('Jede Datei braucht id und path');
    return { id, path: path.slice(0, 500) };
  });
}

/** A building is the Drive folder of a property: one a document already names, else a folder under the person's property roots */
async function building(user, ref) {
  const known = documents.properties(user).find((p) => p.kind === 'building' && p.ref === ref);
  if (known) return known.label;
  for (const root of await propertyFolders.roots(user.email)) {
    const { files = [] } = await call(user.email, 'google_drive_list_folder', { folderId: root.id, pageSize: 200 });
    const hit = files.find((f) => f.id === ref && f.mimeType === FOLDER);
    if (hit) return hit.name;
  }
  return null;
}

/** "<unit_key>", "unit:<unit_key>" or "building:<folder id>" → the link, only when it exists */
async function placeLink(user, value) {
  const s = String(value ?? '').trim();
  if (!s) throw fail('Wohnung oder Gebäude fehlt');
  const parsed = links.parse(s);
  if (parsed?.kind === 'building') {
    const label = await building(user, parsed.ref);
    if (label === null) throw fail('Gebäude unbekannt');
    return { ...parsed, label };
  }
  const ref = parsed?.kind === 'unit' ? parsed.ref : s;
  const unit = (await apps.units(user)).find((u) => String(u.unit_key) === ref);
  if (!unit) throw fail('Wohnung unbekannt');
  return { kind: 'unit', ref, label: unit.label };
}

/** → the counter of the job: 'known' | 'duplicates' | 'adopted' */
async function one(user, file, place) {
  if (documents.byDrive(file.id)) return 'known';
  const meta = await call(user.email, 'google_drive_get_file_metadata', { fileId: file.id });
  file.name = meta.name;
  if (meta.mimeType === FOLDER) throw new Error('Das ist ein Ordner, keine Datei');
  const f = { id: file.id, name: meta.name, webViewLink: meta.webViewLink };
  const { pdf, name, hash, mime, fileId } = await intake.load(user, f);
  if (intake.duplicateOf(f, hash, user.email)) return 'duplicates';
  const { text, missing, technical } = await extract.textOf({ email: user.email, name, base64: pdf.toString('base64'), fileId });
  if (technical || (missing && !text.trim())) throw new Error(`Text unvollständig: ${missing}`);
  const sourceRef = `adopt:${file.id}`;
  try {
    const d = await intake.record(user, f, { pdf, name, text, missing, hash, mime, sourceRef, channel: 'import', folderId: meta.parents?.[0] || null, toFinance: false, status: 'error' });
    // the given flat or building is sure: what was guessed from the text goes
    for (const l of links.list(d.id).filter((x) => x.kind === 'unit' || x.kind === 'building')) links.remove(d.id, l.kind, l.ref);
    links.add(d.id, place);
    documents.markManual(d.id, ['unit']);
    if (!text.trim()) documents.addHint(d.id, 'Kein Text gefunden, bitte Angaben prüfen');
    documents.update(d.id, { status: 'filed', folder_path: file.path, file_name_manual: 1, uncertain: d.uncertain.filter((k) => k !== 'unit'), ...(Number(meta.size) ? { size_bytes: Number(meta.size) } : {}) });
    documents.retitle(d.id);
    return 'adopted';
  } catch (e) {
    const half = documents.byDrive(file.id);
    if (half?.source_ref === sourceRef) documents.discard(half.id);
    throw e;
  }
}

async function adopt(email, { files, unit } = {}) {
  const list = parseFiles(files);
  const before = job(email);
  if (before?.running) throw fail('Es läuft schon eine Bestandserfassung', 409);
  const j = { total: list.length, done: 0, adopted: 0, duplicates: 0, known: 0, failed: 0, errors: [], running: true };
  jobs.set(email, j); // the lock holds from here on, also while the flat is looked up
  const user = { email, role: 'admin' }; // the route is for admins only
  let place;
  try { place = await placeLink(user, unit); } catch (e) { if (before) jobs.set(email, before); else jobs.delete(email); throw e; }
  (async () => {
    for (const file of list) {
      try { j[await aiPause.patiently(() => one(user, file, place))] += 1; } catch (e) {
        j.failed += 1; j.errors.push({ id: file.id, name: file.name || '', path: file.path, reason: String(e.message).slice(0, 300) });
      }
      j.done += 1;
    }
    j.running = false;
  })();
  return j;
}

const wait = async (email) => { while (job(email)?.running) await new Promise((r) => setTimeout(r, 20)); return job(email); };

module.exports = { adopt, job, wait, MAX_FILES };
