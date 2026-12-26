'use strict';
/**
 * Stored pictures and clips must not outlive their originals: deleted files leave the store, replaced ones are made
 * again. If the Synology does not answer in time, the store is used and the question is asked again at night.
 */
const { within } = require('./dsm.js');
const { stamps } = require('./film-stamps.js');
const stored = require('./film-photos.js');
const cache = require('./film-cache.js');

const NIGHT_MS = 60_000;

/** Returns the paths that are gone. photos and videos are paths. */
async function check(photos, videos, ms) {
  const all = [...photos, ...videos];
  const gone = new Set();
  if (!all.length) return gone;
  let found;
  try { found = await within(stamps(all), ms); } catch {
    stored.defer([...photos.filter(stored.has), ...videos.filter((v) => cache.get(v))], videos);
    return gone;
  }
  for (const photo of photos) {
    const now = found.get(photo);
    if (now === undefined) continue;
    if (now === null) gone.add(photo);
    if (now === null || (stored.has(photo) && !stored.same(photo, now))) stored.drop(photo);
  }
  for (const video of videos) {
    const now = found.get(video); const hit = cache.get(video);
    if (now === undefined) continue;
    if (now === null) gone.add(video);
    if (!hit) continue;
    const [size, mtime] = hit.meta.origin || [hit.meta.size, now?.mtime];
    if (now === null || size !== now.size || mtime !== now.mtime) cache.remove(video);
    else if (!hit.meta.origin) cache.stamp(video, now);
  }
  stored.expect(found);
  return gone;
}

/** The night catches up on what could not be asked at a start. */
async function recheck() {
  const { photos, videos } = stored.deferred();
  if (!photos.length && !videos.length) return;
  stored.clearDeferred();
  await check(photos, videos, NIGHT_MS);
}

module.exports = { check, recheck };
