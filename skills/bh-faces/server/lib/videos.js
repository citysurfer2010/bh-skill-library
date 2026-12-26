'use strict';
/**
 * Videos and live photos next to the pictures: path, size, capture time, length, and which still a live video
 * belongs to. Own tables, so the face search is untouched. Albums read before get their videos in a later step.
 */
const { readRange } = require('../../../bh-nas/server/lib/dsm.js');
const { findMoov, parseMoov } = require('../../../bh-nas/server/lib/mp4-meta.js');
const { isHidden } = require('../../../bh-nas/server/lib/photo-pick.js');
const store = require('./store.js');
const { kindOfName } = require('./sources.js');

const FILM_VIDEO = /\.(mov|mp4|m4v)$/i;
const MIN_BYTES = 100 * 1024; const META_BATCH = 5; const LIVE_MAX_S = 6;

// state: NULL header not read yet, 1 read, 2 not readable
const SCHEMA = `
CREATE TABLE IF NOT EXISTS video (path TEXT PRIMARY KEY, album TEXT NOT NULL, source TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER, live_of TEXT, taken TEXT, duration REAL, state INTEGER);
CREATE TABLE IF NOT EXISTS video_album (path TEXT PRIMARY KEY, mtime INTEGER);
CREATE INDEX IF NOT EXISTS video_state ON video(state);`;
const db = () => { const d = store.open(); d.exec(SCHEMA); return d; };

const stem = (f) => `${f.path.replace(/\/[^/]*$/, '')}/${f.name.replace(/\.[^.]*$/, '').replace(/_HEVC$/i, '').toLowerCase()}`;

/** Takes the videos out of an album listing. */
function record(album, entries) {
  const d = db();
  const files = entries.filter((f) => !f.isdir && !isHidden(f.name));
  const still = new Map(files.filter((f) => ['jpeg', 'heif'].includes(kindOfName(f.name))).map((f) => [stem(f), f.path]));
  const add = d.prepare('INSERT OR IGNORE INTO video(path, album, source, size, mtime, live_of) VALUES(?, ?, ?, ?, ?, ?)');
  let found = 0;
  for (const f of files) {
    if (!FILM_VIDEO.test(f.name) || !(f.additional?.size >= MIN_BYTES)) continue;
    found += Number(add.run(f.path, album.path, album.source || 'bilder', f.additional.size, f.additional.time?.mtime || null, still.get(stem(f)) || null).changes);
  }
  d.prepare('INSERT INTO video_album(path, mtime) VALUES(?, ?) ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime').run(album.path, album.mtime || 0);
  return found;
}

/** An album that was read for its pictures but not yet for its videos. */
const nextAlbum = () => db().prepare('SELECT a.* FROM album a LEFT JOIN video_album v ON v.path = a.path WHERE a.scanned_mtime IS NOT NULL AND (v.path IS NULL OR v.mtime <> COALESCE(a.mtime, 0)) ORDER BY a.sort DESC LIMIT 1').get() || null;
const nextHeaders = () => db().prepare('SELECT * FROM video WHERE state IS NULL ORDER BY album DESC, path LIMIT ?').all(META_BATCH);

const local = (seconds) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(seconds * 1000)).replace(/-/g, ':');

/** Length and capture time from the header. Without byte ranges only the start of the file can be read; if the header is not there, the file date stands in. */
async function header(video) {
  try {
    const moov = await findMoov((start, length) => readRange(video.path, start, length), video.size);
    return moov ? parseMoov(moov.data) : null;
  } catch (e) { if (typeof e.code !== 'number') throw e; return null; }
}

async function readHeaders(videos) {
  const save = db().prepare('UPDATE video SET taken = ?, duration = ?, state = ?, live_of = ? WHERE path = ?');
  for (const v of videos) {
    const meta = await header(v);
    // A long video next to a photo of the same name is a video of its own, not a live picture.
    const live = meta && meta.duration > LIVE_MAX_S ? null : v.live_of;
    save.run(meta?.taken || (v.mtime ? local(v.mtime) : null), meta ? Math.round(meta.duration * 10) / 10 : null, meta ? 1 : 2, live, v.path);
  }
  return { videos: videos.length };
}

module.exports = { record, nextAlbum, nextHeaders, readHeaders };
