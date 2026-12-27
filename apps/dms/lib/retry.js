'use strict';
/**
 * „Erneut prüfen“ (21.12.2026): a document that waits (status review or error) is processed again, in the background and under the lock
 * of the person's folder run; several in a row wait for each other.
 *  Never read (also given up after three tries): its file goes back into the inbox and takes the normal way, splitting included.
 *  Read before: read again (retry-read.js).
 * No second row for the same file, parts that exist are not made again, a mail document never goes to finance.
 * What runs is only kept in memory: after a restart the document waits as before and can be started again.
 */
const documents = require('./documents');
const intake = require('./intake');
const gateway = require('./gateway');
const reread = require('./retry-read');
const queue = require('./drop-queue');
const aiPause = require('./ai-pause');
const { isMachineHint } = require('./review-gate');

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const running = new Map(); // document id → its job
const chains = new Map(); // email → the last job of this person

function check(user, d) {
  if (d.owner !== user.email) throw fail('Nur eigene Dokumente lassen sich erneut prüfen', 403);
  if (!['review', 'error'].includes(d.status)) throw fail('Erneut prüfen geht nur unter „Zu prüfen“ oder bei einem Fehler');
  if (d.channel === 'import') throw fail('Übernommene Dokumente laufen über die Seite „Übernahme“');
  if (documents.isPending(d)) throw fail('Die Datei ist noch nicht angekommen');
  if (d.in_progress) throw fail('Das Dokument ist gerade in Arbeit');
  if (!intake.watchOf(user.email)?.inbox_id) throw fail('Erst den Eingangsordner wählen', 400);
  if (aiPause.paused()) throw fail(aiPause.notice().message);
}

/** The file never gave anything: like a new one from the inbox, the row is taken over */
async function fresh(user, w, d, file, parent) {
  if (parent !== w.inbox_id) await gateway.callTool(user.email, 'google_drive_move_file', { fileId: d.drive_id, newParentId: w.inbox_id, oldParentId: parent });
  documents.dropHints(d.id, isMachineHint);
  documents.takeOver(d.id, { status: 'error', problem: 'Noch nicht gelesen', folder_id: w.inbox_id, folder_path: '' });
  const result = {};
  await intake.handle(user, w, file, result);
  const now = documents.get(d.id); // gone when the file turned out to be several documents
  if (now?.status === 'error' && !now.in_progress) await intake.place(user, { ...now, folder_id: w.inbox_id }, { problem: `Erneut prüfen fehlgeschlagen: ${now.problem}`.slice(0, 500) });
}

async function work(user, id) {
  const d = documents.get(id);
  if (!d || !['review', 'error'].includes(d.status)) return;
  const busyKey = d.mail_part && `${user.email}:${d.mail_part}`; if (busyKey) intake.busy.add(busyKey);
  try {
    const w = intake.watchOf(user.email);
    const meta = JSON.parse(await gateway.callTool(user.email, 'google_drive_get_file_metadata', { fileId: d.drive_id, format: 'json' }));
    const parent = meta.parents?.[0] || w.inbox_id;
    const file = { id: d.drive_id, name: d.file_name, webViewLink: d.drive_url };
    if (!d.main_cat && !d.text_excerpt) await fresh(user, w, d, file, parent);
    else await reread.again(user, w, d, file, parent);
  } catch (e) {
    if (!e.aiUnavailable && documents.get(id)) documents.update(id, { problem: `Erneut prüfen fehlgeschlagen: ${e.message}`.slice(0, 500) });
  } finally { if (busyKey) intake.busy.delete(busyKey); }
}

/** d = a document the person may see. Starting twice is one run. */
function start(user, d) {
  if (running.has(d.id)) return;
  check(user, d);
  const { email } = user;
  if (intake.active.has(email) && !chains.has(email)) throw fail('Es läuft schon ein Durchgang, bitte gleich nochmals');
  const job = (chains.get(email) || Promise.resolve()).then(() => work(user, d.id)).catch((e) => console.error('[dms] Erneut prüfen:', e.message)).finally(() => {
    running.delete(d.id);
    if (chains.get(email) !== job) return;
    chains.delete(email); intake.active.delete(email); queue.kickIfOpen(email);
  });
  intake.active.add(email); chains.set(email, job); running.set(d.id, job);
}

const isRunning = (id) => running.has(id);
/** resolves when the person's runs are done (tests) */
const settled = (email) => chains.get(email) || Promise.resolve();

module.exports = { start, isRunning, settled };
