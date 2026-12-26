'use strict';
/**
 * Picture shows: series over the years, single events (photo-events.js) and shows put together by the family.
 * Reads the photo index read-only. Own shows and hidden ones live in photo-shows.json in the family folder.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { albumId, parseAlbum } = require('./photo-pick.js');
const events = require('./photo-events.js');
const places = require('./photo-places.js');
const music = require('./photo-music.js');
const { topicFilter, withTripViews } = require('./photo-topics.js');
const personShows = require('./photo-person-shows.js');
const { hiddenStamp } = require('./photo-people.js');

const TTL_MS = 6 * 3600_000; const MAX_PHOTOS = 200; const MAX_SHOWS = 100; const MIN_SERIES = 2; const MIN_SINGLE = 8; // fewer pictures only appear in the series
const MIN_BYTES = 150 * 1024; const MAX_BYTES = 14 * 1024 * 1024;
let cache = null; let cachedAt = 0;
const reset = () => { cache = null; cachedAt = 0; };

const dir = () => process.env.BH_FAMILY_DIR || '';
const ownFile = () => process.env.BH_SHOWS_FILE || path.join(dir(), 'photo-shows.json');
function own() { try { const d = JSON.parse(fs.readFileSync(ownFile(), 'utf8')); return { shows: d.shows || [], hidden: d.hidden || [] }; } catch (e) { if (e.code === 'ENOENT') return { shows: [], hidden: [] }; throw new Error('Die eigenen Bilderschauen sind nicht lesbar'); } }
function save(data) { const tmp = `${ownFile()}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 }); fs.renameSync(tmp, ownFile()); }

function readIndex() {
  const file = process.env.BH_FACES_DB || path.join(dir(), 'faces.db');
  if (!fs.existsSync(file)) return { photos: [], held: [], albums: [] };
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const cols = new Set(db.prepare('PRAGMA table_info(photo)').all().map((c) => c.name));
    const place = cols.has('lat') ? 'lat, lon, alt' : 'NULL lat, NULL lon, NULL alt'; // older index without places
    const photos = db.prepare(`SELECT path, album, size, taken, pixels, face_count faces, ${place} FROM photo WHERE status = 'done' AND kind IN ('jpeg', 'heif') AND size BETWEEN ? AND ?`).all(MIN_BYTES, MAX_BYTES)
      .map((p) => ({ ...p, day: p.taken ? events.dayOf(p.taken) : null }));
    const allowed = topicFilter(); // work pictures count nowhere: not for trips, places or albums
    const albums = db.prepare('SELECT path, name, source FROM album').all().map((a) => { const x = parseAlbum(a.name); return x && { ...x, path: a.path, source: a.source, id: a.source === 'bilder' ? x.id : albumId(`${a.source}/${a.name}`) }; }).filter(Boolean);
    return { photos: photos.filter((p) => allowed(p.path)), held: photos.filter((p) => !allowed(p.path) && allowed(p.path, undefined, true)), albums };
  } finally { db.close(); }
}

function build() {
  const stamp = JSON.stringify(hiddenStamp());
  if (cache && cache.stamp === stamp && Date.now() - cachedAt < TTL_MS) return cache; // "nicht zeigen" counts at once
  const { photos, held, albums } = readIndex(); const name = places.open();
  const dated = albums.filter((a) => a.source === 'bilder');
  const found = withTripViews(events.detect({ photos, albums: dated, placeName: (spot, tour) => name(spot, tour, events.km) }), { photos, held, albums: dated });
  const byAlbum = new Map(); for (const p of photos) { if (!byAlbum.has(p.album)) byAlbum.set(p.album, []); byAlbum.get(p.album).push(p); }
  const parts = new Map(found.map((e) => [e.id, e]));
  for (const a of albums) if (byAlbum.has(a.path)) parts.set(a.id, { id: a.id, kind: 'album', label: a.label, when: a.when, year: a.year, from: `${a.year}-${a.sort.slice(4)}`, photos: byAlbum.get(a.path), music: 'relax' });
  cache = { found, parts, photos, albums, stamp }; cachedAt = Date.now();
  return cache;
}

const span = (list) => { const y = list.map((e) => e.year).sort(); return y[0] === y[y.length - 1] ? y[0] : `${y[0]}–${y[y.length - 1]}`; };
const count = (list, per) => Math.min(MAX_PHOTOS, list.reduce((n, e) => n + Math.min(e.photos.length, per), 0));

/** An event may gain days while places are still being read, which changes its id; its kind and time still find it. */
function resolve(saved) {
  const { found, parts } = build();
  return parts.get(saved.id) || found.find((e) => e.kind === saved.kind && e.from <= saved.to && e.to >= saved.from);
}

/** Every show with its parts, for playing. Order: own shows, series, single events (newest first). */
function all() {
  const { found, photos, albums } = build(); const data = own();
  if (personShows.forgetGone(data)) save(data);
  const { shows, hidden } = data;
  const mine = shows.map((s) => (s.people ? personShows.showOf(s, photos, albums) : { id: s.id, type: 'own', kind: 'own', label: s.title, parts: [...new Set(s.parts.map(resolve).filter(Boolean))], per: s.perPart, music: s.music })).filter(Boolean)
    .map((s) => ({ ...s, when: s.parts.length ? span(s.parts) : 'Keine Fotos gefunden' }));
  const series = Object.entries(events.KINDS).map(([kind, k]) => { const list = found.filter((e) => e.kind === kind); return { id: `series${kind}`, type: 'series', kind, label: k.series, parts: list, per: k.perPart, music: k.music, when: list.length ? span(list) : '' }; }).filter((s) => s.parts.length >= MIN_SERIES);
  const single = [...found].reverse().filter((e) => e.photos.length >= MIN_SINGLE).map((e) => ({ id: e.id, type: 'event', kind: e.kind, label: e.label, when: e.when, parts: [e], per: 60, music: e.music }));
  return [...mine, ...series, ...single].filter((s) => !hidden.includes(s.id));
}

const list = () => all().map((s) => ({ id: s.id, type: s.type, kind: s.kind, label: s.label, when: s.when, year: s.type === 'event' ? s.parts[0].year : '', photos: count(s.parts, s.per), music: music.of(s.music), ...(s.people ? { people: s.people, draft: s.draft } : s.type === 'own' ? { parts: s.parts.map((p) => p.id), per_part: s.per } : {}) }));

/** The pictures of one show in the order they were taken, or null if the id is unknown. */
function play(id) {
  const show = find(id);
  if (!show) return null;
  const seen = new Set(); const queue = [];
  for (const part of [...show.parts].sort((a, b) => a.from.localeCompare(b.from))) {
    const caption = part.when && !part.label.includes(part.when) ? `${part.label} · ${part.when}` : part.label;
    for (const p of events.choose(part, show.per)) if (!seen.has(p.path)) { seen.add(p.path); queue.push({ path: p.path, caption, ...(p.trip ? { trip: true } : {}) }); }
  }
  // Too many pictures: thin out evenly, so that the last years are not cut off.
  return queue.length <= MAX_PHOTOS ? queue : Array.from({ length: MAX_PHOTOS }, (_, i) => queue[Math.floor((i * queue.length) / MAX_PHOTOS)]);
}

/** The show with its parts, or undefined; looks again if another process may have just created it. */
function find(id) {
  let show = all().find((s) => s.id === id);
  if (!show) { reset(); show = all().find((s) => s.id === id); }
  return show;
}
/** Every event (newest first), then the parts of the own shows: the order in which film clips are prepared. */
const everything = () => [...new Set([...[...build().found].reverse(), ...all().filter((s) => s.type === 'own').flatMap((s) => s.parts)])];

const sources = () => [...build().parts.values()].sort((a, b) => b.from.localeCompare(a.from)).map((p) => ({ id: p.id, kind: p.kind, label: p.label, when: p.when, year: p.year, photos: p.photos.length }));

/** Creates an own show, or changes it when its id is given. */
function store({ show: id, title, parts, per_part: per = 12, music: theme = 'relax' }) {
  const name = String(title || '').trim().slice(0, 60); const known = build().parts;
  if (!name) throw new Error('Der Name der Bilderschau fehlt');
  const ids = [...new Set(Array.isArray(parts) ? parts.map(String) : [])];
  if (!ids.length || ids.length > 100) throw new Error('Bitte 1 bis 100 Ereignisse oder Alben auswählen');
  if (ids.some((p) => !known.has(p))) throw new Error('Mindestens ein Ereignis oder Album gibt es nicht');
  if (!music.has(theme)) throw new Error(`Diese Musik gibt es nicht. Möglich: ${music.names().join(', ')}`);
  const data = own();
  const at = data.shows.findIndex((s) => s.id === id && !s.people);
  if (id && at < 0) throw new Error('Diese eigene Bilderschau gibt es nicht');
  if (!id && data.shows.length >= MAX_SHOWS) throw new Error('Es gibt schon sehr viele eigene Bilderschauen, bitte erst eine löschen');
  const show = { id: id || `own${crypto.randomBytes(6).toString('hex')}`, title: name, parts: ids.map((p) => { const { kind, from, to = from } = known.get(p); return { id: p, kind, from, to }; }), perPart: Math.min(60, Math.max(1, Math.round(Number(per)) || 12)), music: theme };
  if (id) data.shows[at] = show; else data.shows.unshift(show);
  save(data);
  return list().find((s) => s.id === show.id);
}

/** Own shows are deleted, found ones only hidden; pictures are never touched. */
function remove(id) {
  const data = own(); const mine = data.shows.some((s) => s.id === id);
  if (mine) data.shows = data.shows.filter((s) => s.id !== id);
  else if (all().some((s) => s.id === id)) data.hidden.push(id);
  else throw new Error('Diese Bilderschau gibt es nicht');
  save(data);
  return { removed: id, hidden: !mine };
}

function restore(id) { const data = own(); data.hidden = data.hidden.filter((x) => x !== id); save(data); return { restored: id }; }

module.exports = { find, everything, list, play, sources, store, remove, restore, reset, base: build, own, save };
