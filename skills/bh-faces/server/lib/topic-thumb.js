'use strict';
/**
 * The preview of one picture for the review page. Pictures that are not private have it in the database. Private ones
 * (tens of thousands) do not: it is fetched while someone looks, one file at a time, and kept in a small cache only.
 */
const { db } = require('./topic-db.js');
const review = require('./topic-review.js');
const indexer = require('./indexer.js');
const { download } = require('../../../bh-nas/server/lib/dsm.js');
const { sniff, CONTENT_TYPE, MAX_BYTES } = require('./sources.js');

const CACHE_BYTES = 8 * 1024 * 1024; const DIRECT_MAX = 300 * 1024; const DIRECT_MIN = 1000; const LARGE_MAX = 1536 * 1024;
const cache = new Map(); // id -> JPEG, the longest unused first
let held = 0;

function remember(id, jpeg) {
  cache.set(id, jpeg); held += jpeg.length;
  for (const [key, value] of cache) {
    if (held <= CACHE_BYTES || cache.size <= 1) break;
    cache.delete(key); held -= value.length;
  }
}
function recall(id) {
  const jpeg = cache.get(id);
  if (jpeg) { cache.delete(id); cache.set(id, jpeg); }
  return jpeg || null;
}
const reset = () => { cache.clear(); held = 0; };

const tolerant = (e) => { if (typeof e.code !== 'number') throw e; return null; };

/** The local copy, else the Synology's small preview as it is, else the file itself; the worker then makes it small. */
async function fetchPreview(photo) {
  let body = indexer.localCopy(photo);
  if (!body) {
    const small = await download(photo.path, DIRECT_MAX, { thumb: 'medium' }).catch(tolerant);
    if (small && !small.truncated && small.body.length >= DIRECT_MIN && sniff(small.body) === 'jpeg') return small.body;
    const res = await download(photo.path, MAX_BYTES + 1).catch(tolerant);
    body = res && !res.truncated ? res.body : null;
  }
  const kind = body && sniff(body);
  const result = kind && await indexer.look(body, CONTENT_TYPE[kind]);
  return result?.view?.preview ? Buffer.from(result.view.preview, 'base64') : null;
}

// One file at a time, however many pictures the page asks for.
let line = Promise.resolve();
const inTurn = (fn) => { const next = line.then(fn, fn); line = next.catch(() => {}); return next; };

async function fetched(id, path) {
  const known = recall(id);
  if (known) return known;
  const photo = db().prepare("SELECT * FROM photo WHERE path = ? AND status = 'done'").get(path);
  if (!photo || indexer.nasPaused()) return null;
  const jpeg = await fetchPreview(photo);
  if (!jpeg) return null;
  remember(id, jpeg);
  // A picture that has since left the private ones keeps its preview from now on.
  db().prepare("UPDATE topic_view SET thumb = ? WHERE path = ? AND EXISTS (SELECT 1 FROM photo_topic WHERE path = ? AND topic <> 'private')").run(jpeg, path, path);
  return jpeg;
}

/** The Synology's large preview (about 1280 px) for one look: kept neither in the database nor in the cache. */
async function fetchLarge(path) {
  if (indexer.nasPaused()) return null;
  const res = await download(path, LARGE_MAX, { thumb: 'large' }).catch(() => null); // the small one still works then
  return res && !res.truncated && res.body.length >= DIRECT_MIN && sniff(res.body) === 'jpeg' ? res.body : null;
}

async function thumb({ id, large }) {
  const row = review.byId(id);
  if (!row) throw new Error('Dieses Bild gibt es nicht');
  const big = large && await inTurn(() => fetchLarge(row.path));
  if (big) return { jpeg: big.toString('base64') };
  const jpeg = row.thumb ? Buffer.from(row.thumb) : await inTurn(() => fetched(String(id), row.path));
  if (!jpeg) throw new Error('Für dieses Bild gibt es keine Vorschau');
  return { jpeg: jpeg.toString('base64') };
}

module.exports = { thumb, reset, CACHE_BYTES, cached: () => ({ pictures: cache.size, bytes: held }) };
