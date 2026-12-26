'use strict';
/** The night must not hold the process: measured on an index of 30 events with 15.000 photos. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-night-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'photos' });
require('../../../bh-faces/server/lib/store.js').open();
require('../../../bh-faces/server/lib/videos.js').nextHeaders();
const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec('CREATE TABLE photo_topic (path TEXT PRIMARY KEY, topic TEXT NOT NULL); BEGIN');
const album = db.prepare("INSERT INTO album(path, name, sort, source) VALUES (?, ?, ?, 'bilder')");
const photo = db.prepare("INSERT INTO photo(path, album, size, status, kind, taken, pixels, face_count, source) VALUES (?, ?, ?, 'done', 'jpeg', ?, 12000000, 0, 'bilder')");
const topic = db.prepare("INSERT INTO photo_topic(path, topic) VALUES (?, 'private')");
for (let e = 0; e < 30; e++) {
  const year = 2010 + Math.floor(e / 12); const month = String((e % 12) + 1).padStart(2, '0'); const a = `/b/${year}-${month} Urlaub Musterdorf`;
  album.run(a, `${year}-${month} Urlaub Musterdorf`, `${year}${month}`);
  for (let i = 0; i < 500; i++) { const p = `${a}/IMG_${i}.JPG`; photo.run(p, a, 400_000 + i, `${year}:${month}:${String(1 + (i % 14)).padStart(2, '0')} 10:${String(i % 60).padStart(2, '0')}:00`); topic.run(p); }
}
db.exec('COMMIT');

const shows = require('../lib/photo-shows.js');
const data = require('../lib/film-data.js');
const stored = require('../lib/film-photos.js');
const prepare = require('../lib/film-prepare.js');

/** How long one step takes and how long it holds the process at most. */
async function measured() {
  let longest = 0; let last = performance.now();
  const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last - 5); last = now; }, 5);
  await new Promise((r) => setTimeout(r, 20)); longest = 0; last = performance.now();
  const started = performance.now();
  const out = await prepare.prepare(60_000);
  const ms = performance.now() - started;
  await new Promise((r) => setTimeout(r, 20)); clearInterval(beat);
  return { out, ms, longest };
}

test('Nachtschritt ohne Arbeit: unter 1 s, nie laenger als 200 ms am Stueck, fertige Ereignisse bleiben gemerkt', async (t) => {
  assert.equal(shows.everything().length, 30);
  stored.has = () => true; // every preferred picture is there
  let loads = 0; const load = data.load; data.load = (...args) => { loads++; return load(...args); };
  let looks = 0; const videosOf = data.videosOf; data.videosOf = (...args) => { looks++; return videosOf(...args); };
  prepare.setWorker({ drop: async () => {} }, ['headers', 'clip', 'photos']);
  const first = await measured(); const after = loads;
  const second = await measured();
  t.diagnostic(`first ${Math.round(first.ms)} ms / ${Math.round(first.longest)} ms, second ${Math.round(second.ms)} ms / ${Math.round(second.longest)} ms`);
  for (const step of [first, second]) { assert.deepEqual(step.out, { done: true }); assert.ok(step.longest < 200, `held for ${Math.round(step.longest)} ms`); }
  assert.ok(second.ms < 1000, `${Math.round(second.ms)} ms`);
  assert.equal(after, 30); assert.equal(loads, 30, 'nothing is loaded again'); assert.equal(looks, 30);
  db.prepare("INSERT INTO video(path, album, source, size, state) VALUES ('/x/a.mov', '/x', 'bilder', 1, 1)").run();
  const third = await measured();
  assert.equal(looks, 60, 'a new state of the index: every event is looked at again');
  assert.equal(loads, 30, 'the pictures were chosen before'); assert.ok(third.ms < 1000 && third.longest < 200, `${Math.round(third.ms)} ms`);
});
