'use strict';
/**
 * The way of a handed-over file (upload in the DMS, Gmail attachment or whole mail): a placeholder row, then the file into its sub-folder of
 * „DMS Eingang“, then the work in the background (mail-cleanup.run: under the lock of the person's run, at most 5 files per round).
 * The background rounds here take only files that were never tried; a failed one is tried again by the scheduled cleanup (intake.tick),
 * so that several hand-overs in a row do not use up its three tries within a minute.
 */
const { getDb } = require('./db');
const documents = require('./documents');
const transfer = require('./drive-transfer');
const drop = require('./drop-folders');
const cleanup = require('./mail-cleanup');

const FRESH = "(d.channel = 'upload' OR d.mail_id <> '') AND d.status = 'error' AND d.tries = 0 AND d.drive_id NOT LIKE 'pending:%'";

// one flight per person, rounds again while files are left or arrived meanwhile; a round that finds the person's run going waits and tries again
const flights = new Map(); const again = new Set();
const retry = { ms: 30_000, max: 10 };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
function kick(email) {
  again.add(email);
  if (flights.has(email)) return flights.get(email);
  const flight = (async () => {
    let waits = 0;
    while (again.delete(email)) {
      const r = await cleanup.run(email, { fresh: true });
      if (r.left) again.add(email);
      else if (r.busy && waits < retry.max) { waits += 1; await sleep(retry.ms); again.add(email); }
    }
  })().catch((e) => console.error('[dms] Eingang:', e.message)).finally(() => flights.delete(email));
  flights.set(email, flight);
  return flight;
}
/** after a folder run or a restart: files that are still waiting get their round */
const kickIfOpen = (email) => { if (getDb().prepare(`SELECT 1 FROM documents d WHERE d.owner = ? AND ${FRESH} LIMIT 1`).get(email)) kick(email); };
const resume = () => { for (const r of getDb().prepare(`SELECT DISTINCT d.owner FROM documents d WHERE ${FRESH}`).all()) kick(r.owner); };
// Without a watched inbox nobody runs the scheduled cleanup: failed files of these people are tried again here, at most every 10 minutes
const swept = new Map();
async function sweepUnwatched(at) {
  const rows = getDb().prepare("SELECT DISTINCT d.owner FROM documents d JOIN watch w ON w.user_email = d.owner WHERE w.active = 0 AND (d.channel = 'upload' OR d.mail_id <> '') AND d.status = 'error'").all();
  for (const { owner } of rows) if (!(at - swept.get(owner) < 10 * 60_000)) { swept.set(owner, at); await cleanup.run(owner).catch(() => null); }
}
/** resolves when the background work of this person is done (tests, shutdown) */
const settled = (email) => flights.get(email) || Promise.resolve();

const putting = new Set(); // `${email}:${key}`: the same file arriving twice at once is one upload
const isPutting = (email, key) => putting.has(`${email}:${key}`);

/** The file of the placeholder `row` into the sub-folder (not twice: it may have arrived although the answer got lost), then the work starts.
 *  Call isPutting first. Throws what Drive says; the placeholder stays. → the row as it is now */
async function putIn(user, w, { row, folder, key, name, bytes, mime }) {
  const lock = `${user.email}:${key}`; putting.add(lock);
  let up;
  try {
    up = await drop.inSubfolder(user.email, w, folder, async (id) => await drop.arrived(user.email, id, key)
      || transfer.put(user.email, { bytes, name: `${key}_${name}`, parentId: id, mime }));
  } finally { putting.delete(lock); }
  // the cleanup may have taken the file over already (it was in the folder before our answer): then the row is its, not ours
  if (documents.isPending(documents.get(row.id))) documents.update(row.id, { drive_id: up.id, drive_url: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`, status: 'error', problem: 'Noch nicht gelesen' });
  kick(user.email);
  return documents.get(row.id) || documents.byDrive(up.id) || row;
}

module.exports = { putIn, isPutting, kick, kickIfOpen, resume, sweepUnwatched, settled, retry };
