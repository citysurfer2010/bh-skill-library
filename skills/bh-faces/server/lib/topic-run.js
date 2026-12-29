'use strict';
/**
 * One step of the index with the topics in between: new albums and pictures first (their analysis brings the view
 * along), then older pictures without a view, phone libraries from the newest month on, then the rest of the index.
 * One file at a time, like every other step.
 */
const indexer = require('./indexer.js');
const store = require('./store.js');
const { db } = require('./topic-db.js');
const topics = require('./topic-store.js');
const pace = require('./topic-pace.js');
const { syncVideos } = require('./topic-videos.js');
const { call, download } = require('../../../bh-nas/server/lib/dsm.js');
const { sniff, CONTENT_TYPE, MAX_BYTES } = require('./sources.js');

const OFF_MS = 6 * 3600_000; const VIDEO_MS = 6 * 3600_000; const MIN_THUMB = 3000;
const ALBUMS_MS = 24 * 3600_000; // as often as the indexer lists the albums
const META_EVERY = 10; // pictures between two steps for places and video data; one such step reads 20 files
const HUNG = ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'];

/** Phone photos first, newest month first; a picture gets three tries, and one that failed waits until the others are done. */
const nextUnseen = () => db().prepare(`SELECT p.* FROM photo p JOIN album a ON a.path = p.album LEFT JOIN topic_view v ON v.path = p.path
  WHERE p.status = 'done' AND (v.path IS NULL OR (v.vec IS NULL AND v.failed < 3)) ORDER BY COALESCE(v.failed, 0), p.source = 'bilder', a.sort DESC, p.path LIMIT 1`).get() || null;

/** The Synology's preview if it has one; it is a fraction of the file. */
async function preview(photo) {
  try {
    const res = await download(photo.path, MAX_BYTES, { thumb: true });
    return !res.truncated && res.body.length >= MIN_THUMB && sniff(res.body) === 'jpeg' ? res.body : null;
  } catch { return null; } // also a preview that hangs: the file itself is tried next
}

const synologyAnswers = () => call('SYNO.FileStation.Info', 2, 'get').then(() => true, (e) => typeof e.code === 'number');

/** A file that hangs while the Synology otherwise answers is put off and counted; an unreachable Synology is not the file's fault. */
async function stuck(photo, e) {
  const hung = /antwortet nicht/.test(e.message) || HUNG.includes(e.code);
  if (e instanceof indexer.AnalyzerError || !hung || !(await synologyAnswers())) throw e;
  topics.countFailure(photo.path);
  if (photo.phash === null && db().prepare('SELECT failed FROM topic_view WHERE path = ?').get(photo.path).failed >= 3) store.markHashless(photo.path);
  return { topic: 0 };
}

/** Looks at one picture that was analysed before: the local copy, else the preview, else the file itself. */
async function lookAt(photo) {
  let body = indexer.localCopy(photo) || await preview(photo);
  if (!body) {
    let res;
    try { res = await download(photo.path, MAX_BYTES + 1); } catch (e) {
      if (typeof e.code !== 'number') return stuck(photo, e);
      topics.countFailure(photo.path, true); return { topic: 0 };
    }
    body = res.truncated ? null : res.body;
  }
  const kind = body && sniff(body);
  if (!kind) { topics.countFailure(photo.path, true); return { topic: 0 }; }
  let result;
  try { result = await indexer.look(body, CONTENT_TYPE[kind]); } catch (e) { if (e.countsAsAttempt) topics.countFailure(photo.path); throw e; }
  if (!result) { topics.countFailure(photo.path, true); return { topic: 0 }; }
  if (!topics.record(photo.path, result)) { store.setMeta('topicOffUntil', Date.now() + OFF_MS); return { topicUnavailable: true }; }
  return { topic: 1 };
}

/** The next topic step, or null if there is nothing to do for topics right now. */
async function topicStep() {
  if (Date.now() < Number(store.getMeta('topicOffUntil') || 0)) return null;
  // New photos come first: an album list older than a day is renewed by the index before looking at old ones.
  if (Date.now() - Number(store.getMeta('albumsAt') || 0) >= ALBUMS_MS) return null;
  if (store.nextAlbum() || store.nextPending()) return null;
  const photo = nextUnseen();
  if (photo) {
    // Places and video data do not wait for the backfill, but it goes first. The count is reset before the step:
    // one that fails must not come up again before the next pictures.
    const since = Number(store.getMeta('topicLast') || 0);
    store.setMeta('topicLast', since >= META_EVERY ? 0 : since + 1);
    const meta = since >= META_EVERY && await indexer.metaStep();
    if (meta) return meta;
    // Still without hash: load the file once for both. The analysis records the view itself.
    if (photo.phash === null) {
      let done;
      try { done = await indexer.analyzePhoto(photo, false); } catch (e) { return stuck(photo, e); }
      const seen = db().prepare('SELECT 1 FROM topic_view WHERE path = ?').get(photo.path);
      if (done.hashed && !done.twin && !seen) { store.setMeta('topicOffUntil', Date.now() + OFF_MS); return { ...done, topicUnavailable: true }; }
      if (done.hashed) pace.count();
      store.setMeta('topicAt', Date.now());
      return done;
    }
    const done = await lookAt(photo);
    if (done.topic) pace.count();
    store.setMeta('topicAt', Date.now());
    return done;
  }
  if (Date.now() - Number(store.getMeta('topicVideoAt') || 0) < VIDEO_MS) return null;
  store.setMeta('topicVideoAt', Date.now());
  const synced = syncVideos();
  return synced ? { topicVideos: synced } : null;
}

async function step() {
  if (indexer.nasPaused()) return { paused: true };
  const topic = await topicStep();
  if (topic) return topic;
  const done = await indexer.step();
  if (done.faces !== undefined) pace.count(); // a new picture brings its view along
  return done;
}

module.exports = { step, topicStep, lookAt };
