'use strict';
/**
 * Takeover of documents already filed elsewhere, e.g. Zottel's „Verarbeitet“ (21.12.2026). Two steps, nothing moves without approval:
 *  1. scan:  every file of the folder is read and gets its metadata, the new name and the target folder are planned
 *            (status „new“, channel „import“). Drive is only read. Finance is not asked again (Zottel handed the invoices already).
 *  2. apply: the approved documents are renamed and moved like from the inbox (intake.place).
 * Both run in the background; the control page shows the progress (job).
 */
const { getDb } = require('./db');
const gateway = require('./gateway');
const documents = require('./documents');
const extract = require('./extract');
const filing = require('./filing');
const intake = require('./intake');
const aiPause = require('./ai-pause');

const FOLDER = 'application/vnd.google-apps.folder';
const jobs = new Map(); // email → { kind, total, done, failed, problem, running }
const job = (email) => jobs.get(email) || null;

/** The planned name and target of one waiting document (also after a person changed its metadata). */
async function plan(email, d) {
  const w = intake.watchOf(email);
  const t = await filing.target(email, w, d, { dry: true }).catch((e) => ({ problem: e.message }));
  return documents.update(d.id, { plan_name: filing.fileName(d), plan_path: t.problem ? '' : t.path, plan_problem: t.problem || '', uncertain: d.uncertain });
}

async function scan(email, folderId) {
  const w = intake.watchOf(email);
  if (!w?.inbox_id) throw Object.assign(new Error('Erst den Eingangsordner wählen'), { status: 400 });
  if (job(email)?.running) throw Object.assign(new Error('Es läuft schon ein Durchgang'), { status: 409 });
  const list = JSON.parse(await gateway.callTool(email, 'google_drive_list_folder', { folderId, format: 'json', pageSize: 200 }));
  const files = (list.files || []).filter((f) => f.mimeType !== FOLDER && !documents.byDrive(f.id));
  const j = { kind: 'scan', total: files.length, done: 0, failed: 0, problem: '', running: true };
  jobs.set(email, j);
  const user = { email, role: w.role };
  (async () => {
    for (const f of files) {
      try { await aiPause.patiently(async () => {
        if (documents.byDrive(f.id)) return; // taken meanwhile
        const { pdf, name, hash, fileId } = await intake.load(user, f);
        if (intake.duplicateOf(f, hash, email)) j.duplicates = (j.duplicates || 0) + 1; // a document has this file already: a hint there, nothing new
        else {
          const { text, missing } = await extract.textOf({ email, name, base64: pdf.toString('base64'), fileId });
          await plan(email, await intake.record(user, f, { pdf, name, text, missing, hash, channel: 'import', folderId, toFinance: false, status: 'new' }));
        }
      }); } catch (e) { j.failed += 1; j.problem = `${f.name}: ${e.message}`; }
      j.done += 1;
    }
    j.running = false;
  })();
  return j;
}

/** Waiting documents with their plan */
const pending = (viewer) => documents.list({ status: 'new' }, viewer).items.filter((d) => d.channel === 'import');

function apply(email, numbers, viewer) {
  if (job(email)?.running) throw Object.assign(new Error('Es läuft schon ein Durchgang'), { status: 409 });
  const w = intake.watchOf(email);
  const todo = numbers.map((n) => documents.get(n, viewer)).filter((d) => d && d.status === 'new' && d.channel === 'import');
  const j = { kind: 'apply', total: todo.length, done: 0, failed: 0, filed: 0, review: 0, problem: '', running: true };
  jobs.set(email, j);
  (async () => {
    for (const d of todo) {
      try { const out = await intake.place({ email, role: w.role }, d); j[out.status === 'filed' ? 'filed' : 'review'] += 1; } catch (e) { j.failed += 1; j.problem = `${d.number}: ${e.message}`; }
      j.done += 1;
    }
    j.running = false;
  })();
  return j;
}

/** Not taken over: the document leaves the DMS again, the file stays where it is. */
function skip(numbers, viewer) {
  const del = getDb().prepare("DELETE FROM documents WHERE id = ? AND status = 'new' AND channel = 'import'");
  return numbers.reduce((n, x) => { const d = documents.get(x, viewer); return n + (d ? Number(del.run(d.id).changes) : 0); }, 0);
}

const wait = async (email) => { while (job(email)?.running) await new Promise((r) => setTimeout(r, 20)); return job(email); };

module.exports = { scan, apply, skip, pending, plan, job, wait };
