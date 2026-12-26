'use strict';
/** What a film can be made of: the pictures of a show with faces and size, and its videos. Reads the index read-only. */
const fs = require('fs');
const path = require('path');
const events = require('./photo-events.js');
const cache = require('./film-cache.js');
const { TRIPS, topicFilter } = require('./photo-topics.js');
const people = require('./photo-people.js');

const PER_PART = 160; const PER_FILM = 1200;
const OPTIONAL = ['phash', 'width', 'height', 'psharp', 'plight', 'paper'];

function openIndex() {
  const file = process.env.BH_FACES_DB || path.join(process.env.BH_FAMILY_DIR || '', 'faces.db');
  if (!fs.existsSync(file)) return null;
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(file, { readOnly: true });
}
const columns = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));

function videoRows(db) {
  if (!columns(db, 'video').size) return [];
  return db.prepare('SELECT path, album, source, size, taken, duration, live_of FROM video').all().map((v) => ({ ...v, day: v.taken ? events.dayOf(v.taken) : null }));
}

const SCREEN_RECORDING = /(^|\/)(rpreplay|screenrecording|screen recording|bildschirmaufnahme)[^/]*$/i;
/** The same video from two sources (phone library and album). */
const sameVideo = (a, b) => a.size === b.size && ((!!a.taken && a.taken === b.taken) || (!!a.duration && a.duration === b.duration));
/** Without copies; the one with a prepared clip stands for both. */
function unique(videos) {
  const kept = [];
  for (const v of [...videos].sort((a, b) => !!cache.get(b.path, b.size) - !!cache.get(a.path, a.size))) if (!kept.some((k) => sameVideo(k, v))) kept.push(v);
  return videos.filter((v) => kept.includes(v));
}

/** Videos of one event or album: from the same dated folder, or taken during its days. */
function belonging(videos, part, allowed) {
  const albums = new Set(part.photos.map((p) => p.album));
  const days = part.kind !== 'album' && part.from < part.to;
  const trip = TRIPS.has(part.kind);
  // A person film only takes videos that belong directly to one of the person's pictures.
  const times = part.kind === 'person' && part.photos.map((p) => people.seconds(p.taken)).filter(Number.isFinite).sort((a, b) => a - b);
  const stills = times && new Set(part.photos.map((p) => p.path));
  const fits = (v) => (times ? stills.has(v.live_of) || people.near(times, people.seconds(v.taken)) : ((part.kind === 'album' || v.source === 'bilder') && albums.has(v.album)) || (days && v.day >= part.from && v.day <= part.to));
  return unique(videos.filter(fits)
    .filter((v) => !SCREEN_RECORDING.test(v.path) && (!v.live_of || allowed(v.live_of, undefined, trip)) && allowed(v.path, cache.get(v.path, v.size)?.meta.faces, trip)));
}

/** Index, work-picture filter and video rows, each read when first needed and then shared by many loads. */
function snapshot() {
  let db; let allowed; let rows;
  return {
    get db() { if (db === undefined) db = openIndex(); return db; },
    get allowed() { allowed ||= topicFilter(); return allowed; },
    get rows() { rows ||= this.db ? videoRows(this.db) : []; return rows; },
    close() { db?.close(); db = undefined; },
  };
}
const videosOf = (part, index) => belonging(index.rows, part, index.allowed);

/** { photos, videos }: every entry carries the number of its part, so that years and events stay apart. */
function load(show, shared) {
  const index = shared || snapshot(); const { db } = index;
  if (!db) return { photos: [], videos: [] };
  try {
    const { allowed, rows } = index;
    const have = columns(db, 'photo');
    const extra = db.prepare(`SELECT ${OPTIONAL.map((c) => (have.has(c) ? c : `NULL ${c}`)).join(', ')} FROM photo WHERE path = ?`);
    const faces = db.prepare('SELECT box, score, sharpness, fingerprint FROM face WHERE photo = ?');
    const parts = [...show.parts].sort((a, b) => a.from.localeCompare(b.from));
    const perPart = Math.min(PER_PART, Math.ceil(PER_FILM / (parts.length || 1)));
    const seen = new Set(); const photos = []; const videos = [];
    parts.forEach((part, no) => {
      const usable = { ...part, photos: part.photos.filter((p) => allowed(p.path, undefined, p.trip)) };
      for (const p of events.choose(usable, perPart)) {
        if (seen.has(p.path)) continue;
        seen.add(p.path);
        const found = faces.all(p.path).map((f) => { const [x, y, w, h] = JSON.parse(f.box); return { x, y, w, h, sharpness: f.sharpness, fingerprint: f.fingerprint }; });
        photos.push({ ...p, ...extra.get(p.path), faces: found, part: no });
      }
      for (const v of belonging(rows, part, allowed)) if (!seen.has(v.path) && !videos.some((x) => sameVideo(x, v))) { seen.add(v.path); videos.push({ ...v, part: no }); }
    });
    return { photos, videos, parts };
  } finally { if (!shared) index.close(); }
}

module.exports = { load, snapshot, videosOf, sameVideo };
