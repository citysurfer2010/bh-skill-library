'use strict';
/** Night work besides the clips: video headers of the albums that belong to events, and the pictures films prefer. */
const fs = require('fs');
const path = require('path');
const { answers } = require('./dsm.js');
const { stamps } = require('./film-stamps.js');
const data = require('./film-data.js');
const stored = require('./film-photos.js');
const { choose, seeded } = require('./film-select.js');

const PER_EVENT = 45; const PHOTO_BATCH = 40; const HEADER_BATCH = 15; const NEWEST = 5;
const unshowable = new Set();

function unreadAlbums(albums) {
  const file = process.env.BH_FACES_DB || path.join(process.env.BH_FAMILY_DIR || '', 'faces.db');
  if (!albums.length || !fs.existsSync(file)) return false;
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try { return !!db.prepare('SELECT 1 FROM video WHERE state IS NULL AND album IN (SELECT value FROM json_each(?)) LIMIT 1').get(JSON.stringify(albums)); }
  catch (e) { if (/no such table/.test(e.message)) return false; throw e; } finally { db.close(); }
}

/** The video headers of one event: without them its videos have no capture time; 3 s each. { headers } or null. */
async function headers(part, signal) {
  const albums = [...new Set(part.photos.map((p) => p.album))];
  if (!unreadAlbums(albums)) return null;
  const videos = require('../../../bh-faces/server/lib/videos.js');
  let read = 0;
  for (const row of videos.nextHeaders(albums, HEADER_BATCH)) {
    if (signal.aborted) break;
    await videos.readHeaders([row]); read++;
  }
  return { headers: read };
}

/** The pictures a film of this event would take first, one at a time. { photos } or null. */
async function photos(part, no, signal) {
  if (stored.full() && no >= NEWEST) return null; // a full store is only worth changing for new events
  const preferred = choose(data.load({ type: 'event', parts: [part] }).photos, PER_EVENT, seeded(1));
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

module.exports = { headers, photos };
