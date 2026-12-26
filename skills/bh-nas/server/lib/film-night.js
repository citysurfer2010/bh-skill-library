'use strict';
/** Night work besides the clips: video headers of the albums that belong to events, and the pictures films prefer. */
const { answers } = require('./dsm.js');
const { stamps } = require('./film-stamps.js');
const data = require('./film-data.js');
const cache = require('./film-cache.js');
const stored = require('./film-photos.js');
const { choose, seeded } = require('./film-select.js');

const PER_EVENT = 45; const PHOTO_BATCH = 40; const HEADER_BATCH = 15; const NEWEST = 5;
const unshowable = new Set();
const chosen = new WeakMap(); // event -> the pictures a film would take first; a new build makes new events

/** Lets everything else run: the night must not hold the process. */
const breathe = () => new Promise(setImmediate);

/** Albums with videos whose header is not read, asked once per step. */
function unreadAlbums(index) {
  if (!index.db) return new Set();
  try { return new Set(index.db.prepare('SELECT DISTINCT album FROM video WHERE state IS NULL').all().map((r) => r.album)); }
  catch (e) { if (/no such table/.test(e.message)) return new Set(); throw e; }
}

/** What can make a finished event unfinished again, besides a new build of the events (which makes new parts). */
function standOf(index) {
  let videos = '';
  try { videos = JSON.stringify(index.db?.prepare('SELECT COUNT(*) n FROM video').get()); } catch (e) { if (!/no such table/.test(e.message)) throw e; }
  return `${videos}|${stored.generation()}|${cache.generation()}`;
}

/** The video headers of one event: without them its videos have no capture time; 3 s each. { headers } or null. */
async function headers(part, unread, signal) {
  const albums = [...new Set(part.photos.map((p) => p.album))];
  if (!albums.some((a) => unread.has(a))) return null;
  const videos = require('../../../bh-faces/server/lib/videos.js');
  let read = 0;
  for (const row of videos.nextHeaders(albums, HEADER_BATCH)) {
    if (signal.aborted) break;
    await videos.readHeaders([row]); read++;
  }
  return { headers: read };
}

/** The pictures a film of this event would take first, one at a time. { photos } or null. */
async function photos(part, no, index, signal) {
  if (stored.full() && no >= NEWEST) return null; // a full store is only worth changing for new events
  let preferred = chosen.get(part);
  if (!preferred) {
    const usable = data.load({ type: 'event', parts: [part] }, index).photos;
    await breathe();
    preferred = choose(usable, PER_EVENT, seeded(1)).map((p) => ({ path: p.path }));
    chosen.set(part, preferred);
  }
  const missing = preferred.filter((p) => !stored.has(p.path) && !stored.hopeless(p.path) && !unshowable.has(p.path)).slice(0, PHOTO_BATCH);
  if (!missing.length) return null;
  stored.expect(await stamps(missing.map((p) => p.path)).catch(() => new Map()));
  let loaded = 0;
  for (const p of missing) {
    if (signal.aborted) break;
    try {
      await stored.load(p.path);
      if (stored.has(p.path)) loaded++; else unshowable.add(p.path);
    } catch (e) {
      if (typeof e.code === 'number') unshowable.add(p.path);
      else if (await answers()) stored.count(p.path); // this file hangs: on with the next
      else throw e;
    }
  }
  return { photos: loaded };
}

module.exports = { headers, photos, unreadAlbums, standOf, breathe };
