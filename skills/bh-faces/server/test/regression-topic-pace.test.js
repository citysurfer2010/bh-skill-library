'use strict';
/** Night of 28.12.2026: 383 instead of 4,500 pictures, because places took every second step and a failing one repeated. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-pace-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');
const pace = require('../lib/topic-pace.js');

test('Restnaechte aus der gemessenen Nacht', () => {
  const DAY = 24 * 3600_000;
  const evening = Date.parse('2026-12-28T22:30:00Z'); const morning = Date.parse('2026-12-29T05:00:00Z'); const breakfast = Date.parse('2026-12-29T07:00:00Z');
  assert.equal(pace.nightsLeft(3000, evening), 3, 'before the first measured night');
  assert.equal(pace.nightOf(evening), pace.nightOf(morning));
  pace.count(evening);
  assert.equal(pace.nightsLeft(3000, evening), 3, 'one picture is no measurement yet');
  for (let i = 0; i < 3; i++) pace.count(morning);
  assert.equal(pace.nightsLeft(40, breakfast), 10, 'finished as soon as the window closes');
  pace.count(evening + DAY); pace.count(evening + DAY);
  assert.equal(pace.nightsLeft(40, evening + DAY), 10, 'the running night does not lower the pace');
  assert.equal(pace.nightsLeft(40, breakfast + DAY), 20, 'a slower night counts once it is over');
  assert.equal(pace.nightsLeft(0, breakfast), 0);
});

test('Ein gescheiterter Ortsschritt kommt nicht sofort wieder', async () => {
  const run = require('../lib/topic-run.js');
  store.upsertAlbum({ path: '/Bilder/A', name: 'A', sort: '2026', mtime: 1 });
  store.addPhoto({ path: '/Bilder/A', source: 'bilder' }, { path: '/Bilder/A/a.jpg', additional: { size: 1 } }, 'jpeg');
  store.open().exec("UPDATE album SET scanned_mtime = mtime; UPDATE photo SET status = 'done', phash = ''");
  store.setMeta('albumsAt', Date.now()); store.setMeta('topicLast', 10);
  const real = indexer.metaStep; indexer.metaStep = async () => { throw new Error('Synology antwortet nicht'); };
  try { await assert.rejects(run.topicStep(), /antwortet nicht/); } finally { indexer.metaStep = real; }
  assert.equal(store.getMeta('topicLast'), '0');
});
