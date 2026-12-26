'use strict';
/**
 * Keeps work pictures and paperwork out of the family shows. The only place that reads photo_topic
 * (written by the classification, see skill bh-faces): topic private | work | paper | unsure.
 * 'work' and 'paper' are never shown, 'unsure' only with faces on it or as part of a recognised trip
 * (landscapes, museums and old towns far from home). No table or no row: as before.
 */
const fs = require('fs');
const path = require('path');
const events = require('./photo-events.js');
const people = require('./photo-people.js');

const TRIPS = new Set(['ski', 'summer', 'travel']);
const AWAY_KM = 60; // as far as a trip starts (photo-events.js)

/** (path, kept): every copy and the picture it stands for. A same-size copy has no twin_of and takes it from its sibling. */
const KEPT_SQL = `SELECT path, twin_of kept FROM photo WHERE status = 'duplicate' AND twin_of IS NOT NULL
  UNION ALL SELECT d.path, COALESCE(s.twin_of, s.path) FROM photo d JOIN photo s ON s.size = d.size AND s.kind = d.kind AND s.path <> d.path
  WHERE d.status = 'duplicate' AND d.twin_of IS NULL AND (s.status <> 'duplicate' OR s.twin_of IS NOT NULL)`;

/** Returns allowed(path, faces, trip). `faces` overrides the number in the index, e.g. for video stills; `trip`: it belongs to a trip. */
function topicFilter() {
  const file = process.env.BH_FACES_DB || (process.env.BH_FAMILY_DIR && path.join(process.env.BH_FAMILY_DIR, 'faces.db'));
  const topics = new Map();
  if (file && fs.existsSync(file)) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      for (const r of db.prepare("SELECT t.path, t.topic, p.face_count faces FROM photo_topic t LEFT JOIN photo p ON p.path = t.path WHERE t.topic <> 'private'").iterate()) topics.set(r.path, r);
      // A copy counts as what the kept picture is, private included.
      for (const r of db.prepare(`SELECT c.path, t.topic, k.face_count faces FROM (${KEPT_SQL}) c JOIN photo_topic t ON t.path = c.kept LEFT JOIN photo k ON k.path = c.kept`).iterate()) {
        if (r.topic === 'private') topics.delete(r.path); else topics.set(r.path, r);
      }
    } catch (e) {
      // Not classified yet is fine; any other failure must not let work pictures through.
      if (!/no such table/.test(e.message)) throw e;
    } finally { db.close(); }
  }
  const hidden = people.hiddenPhotos(); // "nicht zeigen" counts everywhere, whatever the topic
  return (photo, faces, trip = false) => {
    if (hidden.has(photo)) return false;
    const t = topics.get(photo);
    if (!t) return true;
    if (t.topic === 'unsure') return trip || (faces ?? t.faces ?? 0) > 0;
    return t.topic !== 'work' && t.topic !== 'paper';
  };
}

/**
 * Gives the recognised trips their unsure pictures back, after they were detected without them, so that dates, places
 * and ids stay as they are. `held`: unsure pictures without faces. They join a trip of several days if taken during it
 * and not near home, and a trip known from a dated folder if they lie in that folder. Returned entries carry `trip`.
 */
function withTripViews(found, { photos, held, albums }) {
  if (!held.length) return found.map((e) => (TRIPS.has(e.kind) ? { ...e, trip: true } : e));
  const homes = events.homes(events.locatedDays(photos.filter((p) => p.day)));
  const away = (p) => { const home = p.day && homes.get(p.day.slice(0, 4)); return p.lat == null || !home || events.km(p, home) >= AWAY_KM; };
  const folders = new Map(albums.map((a) => [a.path, events.folderKind(a.name)]));
  return found.map((e) => {
    if (!TRIPS.has(e.kind)) return e;
    const named = new Set(e.photos.map((p) => p.album).filter((a) => folders.get(a) === e.kind));
    const have = new Set(e.photos.map((p) => p.path));
    const views = held.filter((p) => !have.has(p.path) && away(p) && (named.has(p.album) || (e.from < e.to && p.day >= e.from && p.day <= e.to)));
    return { ...e, trip: true, photos: [...e.photos, ...views.map((p) => ({ ...p, trip: true }))] };
  });
}

module.exports = { TRIPS, KEPT_SQL, topicFilter, withTripViews };
