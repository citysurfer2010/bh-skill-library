'use strict';
/**
 * Upload in the DMS (22.12.2026): a person puts a file (PDF, photo) into the page; it goes the same way as everything else. The DMS has no file store,
 * so the file goes into „DMS Eingang/Upload“ (never the inbox itself: the folder run does not look there), named „<key>_<name>“ (key = first 16 hex of the sha256),
 * and is processed at once (drop-queue.js, the same way as mail: read, split, classify, file, hand over to finance). The answer to the browser comes when the file is in Drive; the work goes on in the background.
 * Channel upload, source_ref = upload:<key>. The placeholder row (drive_id „pending:upload:<key>“) comes before the upload and stays: it is the state of the file
 * (waiting → in Drive → processed). A retry finds a file that arrived although the answer got lost (name prefix) and does not upload twice.
 * The same content twice (also from mail or the inbox) makes no second document. Unlike mail the DMS hands uploads to finance itself (finance-handover.js, once).
 * If the person's folder run is going, nothing is lost: the file waits in Drive and the next round of the cleanup (after each folder run) takes it.
 */
const crypto = require('crypto');
const { getDb } = require('./db');
const documents = require('./documents');
const intake = require('./intake');
const drop = require('./drop-folders');
const queue = require('./drop-queue');
const kinds = require('./file-kinds');

const MAX_BYTES = 30 * 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const summary = (d, duplicate) => ({ number: d.number, status: d.status, duplicate, in_progress: !!d.in_progress, ...(d.problem && !d.in_progress ? { problem: d.problem } : {}) });

/** { name, bytes } → { name, mime, bytes } or the error for the browser */
function check({ name, bytes }) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw fail('Die Datei ist leer');
  if (bytes.length > MAX_BYTES) throw fail('Die Datei ist größer als 30 MB', 413);
  const kind = kinds.sniff(bytes);
  if (!kind) throw fail('Nur PDF, JPG, PNG, HEIC, WebP oder TIFF', 415);
  return { name: kinds.cleanName(name, kind), mime: kind.mime, bytes };
}

/** user = { email, role } → { number, status, duplicate, in_progress } ; a new file is waiting for its processing */
async function ingest(user, input) {
  const { name, mime, bytes } = check(input);
  const w = intake.watchOf(user.email);
  if (!w?.inbox_id) throw fail('Kein Eingangsordner eingerichtet (DMS, Einstellungen)', 409);
  const hash = sha256(bytes); const key = hash.slice(0, 16); const ref = `upload:${key}`;
  const known = documents.bySourceRef(ref, user.email);
  const stale = documents.huskOf(user.email, hash, key); // an earlier try at this file that never got read, its Drive file gone: put it in again instead of „Dublette“
  if (!stale && known && !documents.isPending(known)) return summary(known, true);
  const same = known || stale ? null : documents.byHash(hash, user.email) || documents.byOriginKey(user.email, key); // also from mail, the inbox, a placeholder, a part of a file that was split
  if (same) { documents.addHint(same.id, `Gleiche Datei nochmals hochgeladen: ${name}`.slice(0, 300)); return summary(same, true); }
  // the placeholder comes first and stays (no await before it: two equal files at once make one row)
  const fresh = { drive_id: `pending:${ref}`, file_name: name, mime, size_bytes: bytes.length, content_hash: hash, origin_key: key, source_ref: ref, channel: 'upload', status: 'error', problem: 'Noch nicht hochgeladen' };
  const ph = stale ? documents.takeOver(stale.id, fresh) : known || documents.create(fresh, user.email);
  if (queue.isPutting(user.email, key)) return summary(ph, true); // the same file is being put into Drive right now
  try {
    return summary(await queue.putIn(user, w, { row: ph, folder: drop.UPLOAD_FOLDER, key, name, bytes, mime }), false);
  } catch (e) {
    documents.update(ph.id, { problem: 'Hochladen nach Drive fehlgeschlagen' });
    throw fail(`Das Hochladen nach Drive hat nicht geklappt: ${e.message}`.slice(0, 300), 502);
  }
}

module.exports = { ingest, check, MAX_BYTES };
