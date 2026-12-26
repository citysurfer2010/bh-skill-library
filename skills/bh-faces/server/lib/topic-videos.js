'use strict';
/**
 * Videos get their topic without being loaded: a live video that of its photo, any other video 'work' if the
 * pictures taken around it in the same album are work pictures. The video table belongs to the film index.
 */
const { db, putAuto } = require('./topic-db.js');
const rules = require('./topic-rules.js');
const { KEPT_SQL } = require('../../../bh-nas/server/lib/photo-topics.js');

const NEAR_S = 1800; const MIN_PICTURES = 3; const SHARE = 0.7;
const exif = (s) => new Date(s * 1000).toISOString().slice(0, 19).replace(/-/g, ':').replace('T', ' ');

/** The videos taken on one of the days, or belonging to a photo of one; without days all. A copy stands for the kept photo. */
function videosOf(d, days, kept) {
  const all = d.prepare('SELECT path, album, size, taken, live_of FROM video').all().map((v) => ({ ...v, still: kept.get(v.live_of) || v.live_of }));
  if (!days) return all;
  const taken = d.prepare('SELECT taken FROM photo WHERE path = ?');
  const wanted = new Set(days);
  const on = (s) => wanted.has(String(s || '').slice(0, 10));
  const sizes = new Set(all.filter((v) => on(v.taken) || (v.still && on(taken.get(v.still)?.taken))).map((v) => v.size));
  return all.filter((v) => sizes.has(v.size)); // with the same video elsewhere
}

/** `days` ("YYYY:MM:DD") limits the work to the videos a change on those days can reach. */
function syncVideos(days) {
  const d = db();
  if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video'").get()) return 0;
  const around = d.prepare(`SELECT t.topic, p.face_count faces FROM photo p JOIN photo_topic t ON t.path = p.path WHERE p.album = ? AND p.taken BETWEEN ? AND ?`);
  const still = d.prepare('SELECT topic, score FROM photo_topic WHERE path = ?');
  const drop = d.prepare("DELETE FROM photo_topic WHERE path = ? AND set_by <> 'person'");
  const kept = new Map(d.prepare(KEPT_SQL).all().map((r) => [r.path, r.kept]));
  const list = videosOf(d, days, kept);
  const bySize = new Map(); const results = new Map(); // the same video (byte size) in an album of copies takes the topic over
  for (const v of list) {
    let found = v.live_of ? still.get(v.still) || still.get(v.live_of) : null;
    const t = !found && rules.seconds(v.taken);
    if (t) {
      const near = around.all(v.album, exif(t - NEAR_S), exif(t + NEAR_S));
      const work = near.filter((n) => n.topic === 'work' || n.topic === 'paper').length;
      if (near.length >= MIN_PICTURES && work >= SHARE * near.length) found = { topic: 'work', score: work / near.length };
    }
    if (!found) continue;
    results.set(v.path, found);
    if (!bySize.has(v.size) || found.topic === 'work' || found.topic === 'paper') bySize.set(v.size, found);
  }
  let count = 0;
  for (const v of list) {
    const found = results.get(v.path) || bySize.get(v.size);
    if (found) { putAuto(v.path, found.topic, found.score); count++; } else drop.run(v.path);
  }
  return count;
}

module.exports = { syncVideos };
