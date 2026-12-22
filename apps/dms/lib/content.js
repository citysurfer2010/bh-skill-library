'use strict';
/**
 * The file of a document for the viewer in the panel (/api/documents/:ref/content). It is fetched as the person looking, so their
 * Drive rights apply on top of the DMS rights. Held in memory only, for a short time, never written to disk.
 */
const transfer = require('./drive-transfer');
const documents = require('./documents');
const kinds = require('./file-kinds');

const MAX = Number(process.env.DMS_VIEW_MAX_BYTES) || 35 * 1024 * 1024;
const CACHE_MAX = 80 * 1024 * 1024;
const KEEP_MS = 5 * 60_000;
const SHOWN = ['application/pdf', 'image/jpeg', 'image/png'];

const cache = new Map(); // oldest first
const running = new Map();
const fail = (message, status) => Object.assign(new Error(message), { status });
const tooLarge = () => fail(`Die Datei ist für die Vorschau zu groß (über ${Math.round(MAX / 1024 / 1024)} MB). Bitte in Drive öffnen.`, 413);

const drop = (key) => { clearTimeout(cache.get(key)?.timer); cache.delete(key); };
function keep(key, entry) {
  drop(key);
  if (entry.bytes.length > CACHE_MAX) return;
  let used = entry.bytes.length;
  for (const e of cache.values()) used += e.bytes.length;
  for (const k of [...cache.keys()]) { if (used <= CACHE_MAX) break; used -= cache.get(k).bytes.length; drop(k); }
  entry.timer = setTimeout(() => cache.delete(key), KEEP_MS); entry.timer.unref();
  cache.set(key, entry);
}

async function fetchFile(email, d) {
  let raw;
  try { raw = await transfer.get(email, d.drive_id, { max: MAX }); } catch (e) {
    if (e.code === 'TOO_LARGE') throw tooLarge();
    console.error(`[dms] Vorschau ${d.number}: ${e.message}`);
    throw /404|403|not found|permission/i.test(e.message) ? fail('Die Datei ist in Drive nicht erreichbar.', 404) : fail('Die Datei ließ sich nicht aus Drive laden.', 502);
  }
  if (raw.bytes.length > MAX) throw tooLarge();
  const type = raw.bytes.subarray(0, 1024).includes('%PDF-') ? 'application/pdf' : kinds.sniff(raw.bytes)?.mime;
  if (!SHOWN.includes(type)) throw fail('Diese Dateiart kann hier nicht angezeigt werden.', 415);
  return { bytes: raw.bytes, type };
}

/** → { bytes, type } of the file of this document, for this person */
async function load(email, d) {
  if (!d.drive_id || documents.isPending(d)) throw fail('Zu diesem Dokument gibt es noch keine Datei.', 404);
  if (d.size_bytes > MAX) throw tooLarge();
  const key = `${email}\n${d.drive_id}\n${d.content_hash || ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!running.has(key)) running.set(key, fetchFile(email, d).then((e) => { keep(key, e); return e; }).finally(() => running.delete(key)));
  return running.get(key);
}

/** inline, with the name of the document for saving */
function send(res, d, { bytes, type }) {
  const name = String(d.file_name || d.number);
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  res.set({
    'Content-Type': type,
    'Content-Disposition': `inline; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.send(bytes);
}

const clear = () => [...cache.keys()].forEach(drop);

module.exports = { load, send, clear, MAX };
