'use strict';
/**
 * One Drive file kept in memory for a few minutes (21.12.2026): a long scan is read over several files.text calls and is fetched once.
 * Only ever one file per process; the metadata is asked each time (access and version).
 */
const driveBytes = require('./drive-bytes.js');

const KEEP_MS = 5 * 60_000;
let kept = null; // { key, file (promise), timer }
const drop = () => { if (kept) clearTimeout(kept.timer); kept = null; };

/** → { name, mimeType, content } of a PDF or image in Drive, at most 30 MB */
async function read(fileId) {
  const m = await driveBytes.meta(fileId);
  if (m.mimeType !== 'application/pdf' && !String(m.mimeType).startsWith('image/')) throw new Error('Nur PDF und Bilder lassen sich per fileId lesen');
  if (Number(m.size) > driveBytes.MAX_LARGE) throw new Error('Die Datei ist größer als 30 MB');
  const key = `${fileId}:${m.md5Checksum || m.modifiedTime}`;
  if (kept?.key !== key) {
    drop();
    kept = { key, file: driveBytes.driveFile(fileId, null, { max: driveBytes.MAX_LARGE, known: m }) };
    kept.file.catch(() => { if (kept?.key === key) drop(); });
  }
  const current = kept;
  clearTimeout(current.timer); current.timer = setTimeout(drop, KEEP_MS); current.timer.unref();
  const f = await current.file;
  return { name: m.name, mimeType: m.mimeType, content: f.content };
}

module.exports = { read, drop };
