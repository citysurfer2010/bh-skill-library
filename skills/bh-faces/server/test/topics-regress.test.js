'use strict';
/** Cases found in the independent review of the topic classification. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topics-regress-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db'); process.env.BH_FACES_URL = 'http://faces.invalid';
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const dsm = require('../../../bh-nas/server/lib/dsm.js');
const { topicFilter } = require('../../../bh-nas/server/lib/photo-topics.js');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');
const videos = require('../lib/videos.js');
const vectors = require('../lib/topic-vectors.json');
const topics = require('../lib/topic-store.js');
const review = require('../lib/topic-review.js');
const run = require('../lib/topic-run.js');
const { syncVideos } = require('../lib/topic-videos.js');
const { db, idOf } = require('../lib/topic-db.js');

const ALBUM = '/Bilder/2026 A';
const viewOf = (name) => ({ vec: vectors.classes.find((c) => c.name === name).vec, preview: Buffer.from('jpeg').toString('base64') });
const reset = () => { store.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(process.env.BH_FACES_DB + s, { force: true }); };
let no = 0;
function add(name, { size = 500_000 + ++no, album = ALBUM } = {}) {
  store.upsertAlbum({ path: album, name: '2026 A', sort: '202601', mtime: 1, source: 'bilder' });
  const p = `${album}/${name}`;
  store.addPhoto({ path: album, source: 'bilder' }, { path: p, additional: { size } }, 'jpeg');
  return p;
}
function seen(p, cls, { taken = '2026:03:04 10:00:00', faces = [], phash = '', pixels = 1000 } = {}) {
  store.saveResult(p, { taken, faces, phash, pixels });
  topics.record(p, { view: viewOf(cls) });
  return p;
}
const row = (p) => db().prepare('SELECT topic, set_by FROM photo_topic WHERE path = ?').get(p);
const video = (p, live) => { videos.nextAlbum(); db().prepare("INSERT INTO video(path, album, source, size, taken, live_of, state) VALUES(?, ?, 'bilder', 1, ?, ?, 1)").run(p, ALBUM, '2026:03:04 10:00:00', live); };
const quiet = () => {
  store.setMeta('albumsAt', Date.now());
  videos.nextAlbum();
  db().prepare('UPDATE album SET scanned_mtime = mtime').run();
  db().prepare('UPDATE photo SET place_state = 0, width = 1').run();
  db().prepare('INSERT OR REPLACE INTO video_album(path, mtime) SELECT path, mtime FROM album').run();
};
const json = (o) => ({ type: 'application/json', truncated: false, body: Buffer.from(JSON.stringify(o)) });
const jpeg = { type: 'image/jpeg', truncated: false, body: Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.alloc(5000)]) };

test('Kopie eines Arbeitsfotos bleibt draussen, auch das Live-Video daneben', () => {
  reset();
  seen(add('site.jpg', { size: 700_000 }), 'construction');
  const copy = add('copy.jpg', { size: 700_000, album: '/Bilder/2026 B' });
  video(`${ALBUM}/live.mov`, copy);
  syncVideos();
  assert.equal(topicFilter()(copy), false);
  assert.equal(row(`${ALBUM}/live.mov`).topic, 'work');
  assert.equal(review.status().topics.work, 1, 'the copy is not counted');
});

test('Wahl der Person wandert auf das groessere Bild, in beiden Richtungen', () => {
  for (const [first, second] of [[1000, 2000], [2000, 1000]]) {
    reset();
    const old = seen(add('old.jpg'), 'construction', { phash: '00ff00ff00ff00ff', pixels: first });
    review.choose({ topic: 'private', ids: [idOf(old)] });
    const next = seen(add('new.jpg'), 'construction', { phash: '00ff00ff00ff00ff', pixels: second });
    const kept = second > first ? next : old;
    assert.deepEqual({ ...row(kept) }, { topic: 'private', set_by: 'person' });
  }
  // The copy is the chosen one and only now gets its hash: the choice moves too.
  reset();
  const big = seen(add('big.jpg'), 'construction', { phash: '0f0f0f0f0f0f0f0f', pixels: 2000 });
  const small = seen(add('small.jpg'), 'construction', { taken: '2026:03:04 10:00:00' });
  review.choose({ topic: 'private', ids: [idOf(small)] });
  store.saveResult(small, { taken: '2026:03:04 10:00:00', phash: '0f0f0f0f0f0f0f0f', pixels: 1000 }, false);
  assert.deepEqual({ ...row(big) }, { topic: 'private', set_by: 'person' });
});

test('Jedes erkannte Gesicht verhindert beruflich, auch ein kleines; auch als Beispiel', () => {
  reset();
  const small = { box: [0.4, 0.4, 0.04, 0.06], score: 0.95, sharpness: 50, fingerprint: Buffer.alloc(512).toString('base64'), crop: null };
  const p = seen(add('a.jpg'), 'construction', { faces: [small] });
  assert.equal(row(p).topic, 'unsure');
  const other = seen(add('b.jpg'), 'construction', { taken: '2026:03:04 15:00:00' });
  review.choose({ topic: 'work', ids: [idOf(other)] });
  assert.equal(row(p).topic, 'unsure');
});

test('Zweite gleiche Wahl legt kein neues Zurueck an', () => {
  reset();
  const p = seen(add('a.jpg'), 'construction');
  const first = review.choose({ topic: 'private', ids: [idOf(p)] });
  assert.deepEqual(review.choose({ topic: 'private', ids: [idOf(p)] }), { changed: 0, undo: null });
  review.undo({ undo: first.undo });
  assert.equal(row(p).topic, 'work');
});

test('Alte Albumliste oder wartende Ortsdaten: der Nachlauf laesst dem Index den Vortritt', async () => {
  reset();
  const a = add('a.jpg'); store.saveResult(a, { faces: [], phash: '' });
  const b = add('b.jpg'); store.saveResult(b, { faces: [], phash: '' });
  dsm.setTransport(async (p) => (p.method === 'login' ? json({ success: true, data: { sid: 'S' } }) : jpeg));
  indexer.setAnalyzer(async () => ({ view: viewOf('construction') }));
  quiet();
  store.setMeta('albumsAt', Date.now() - 25 * 3600_000);
  assert.equal(await run.topicStep(), null);
  quiet();
  db().prepare('UPDATE photo SET place_state = NULL').run();
  assert.deepEqual(await run.topicStep(), { topic: 1 });
  const c = add('c.jpg'); store.saveResult(c, { faces: [] });
  db().prepare('UPDATE photo SET phash = NULL, place_state = 0, width = 1 WHERE path = ?').run(c);
  db().prepare('UPDATE photo SET place_state = NULL WHERE path <> ?').run(c);
  db().prepare('UPDATE album SET scanned_mtime = mtime').run();
  store.setMeta('topicLast', 9);
  assert.deepEqual(await run.topicStep(), { topic: 1 }, 'pictures first, places every tenth time');
  const d = add('d.jpg'); store.saveResult(d, { faces: [], phash: '' });
  db().prepare('UPDATE photo SET phash = NULL, place_state = 0, width = 1 WHERE path = ?').run(d);
  assert.equal((await run.topicStep()).places, 2);
  assert.equal((await run.topicStep()).hashed, true);
});

test('Haengende Datei haelt den Lauf nicht an; ohne Synology zaehlt nichts', async () => {
  reset();
  const hung = add('a.jpg'); store.saveResult(hung, { faces: [], phash: '' });
  const fine = add('b.jpg'); store.saveResult(fine, { faces: [], phash: '' });
  quiet();
  let up = false;
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (!up || String(p.path).includes('a.jpg')) throw new Error('Synology antwortet nicht');
    return p.api === 'SYNO.FileStation.Info' ? json({ success: true, data: {} }) : jpeg;
  });
  indexer.setAnalyzer(async () => ({ view: viewOf('construction') }));
  const failed = () => db().prepare('SELECT failed FROM topic_view WHERE path = ?').get(hung)?.failed || 0;
  await assert.rejects(run.topicStep(), /antwortet nicht/);
  assert.equal(failed(), 0);
  up = true;
  assert.deepEqual(await run.topicStep(), { topic: 0 });
  assert.deepEqual(await run.topicStep(), { topic: 1 }, 'the next picture comes first');
  assert.equal(row(fine).topic, 'work');
  await run.topicStep(); await run.topicStep();
  assert.equal(failed(), 3);
  assert.equal(await run.topicStep(), null);
});

test('Haengende Datei beim Hash-Nachtrag wird nach drei Versuchen zurueckgestellt', async () => {
  reset();
  const hung = add('a.jpg'); store.saveResult(hung, { faces: [] });
  db().prepare('UPDATE photo SET phash = NULL').run();
  quiet();
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (p.api === 'SYNO.FileStation.Info') return json({ success: true, data: {} });
    throw new Error('Synology antwortet nicht');
  });
  for (let i = 0; i < 3; i++) assert.deepEqual(await run.topicStep(), { topic: 0 });
  assert.equal(store.nextBackfill(), null);
});

test('503 beschaeftigt zaehlt nicht als Bildfehler', async () => {
  const real = global.fetch;
  global.fetch = async () => ({ status: 503, ok: false });
  indexer.setAnalyzer(null);
  try {
    await assert.rejects(indexer.look(Buffer.alloc(3), 'image/jpeg'), (e) => e instanceof indexer.AnalyzerError && e.countsAsAttempt === false);
  } finally { global.fetch = real; }
});

test('Dasselbe Video in einem Album aus Kopien erbt die Art', () => {
  reset();
  const still = seen(add('site.jpg'), 'construction');
  video(`${ALBUM}/clip.mov`, still);
  db().prepare("INSERT INTO video(path, album, source, size, taken, live_of, state) VALUES('/Bilder/2026 B/clip.mov', '/Bilder/2026 B', 'bilder', 1, '2026:03:04 10:00:00', NULL, 1)").run();
  syncVideos();
  assert.equal(row('/Bilder/2026 B/clip.mov').topic, 'work');
  review.choose({ topic: 'private', ids: [idOf(still)] });
  assert.equal(row('/Bilder/2026 B/clip.mov').topic, 'private');
});

test('Grosse Vorschau: beim Oeffnen geholt, nicht gespeichert', async () => {
  reset();
  const thumbs = require('../lib/topic-thumb.js');
  thumbs.reset();
  const p = seen(add('a.jpg'), 'construction');
  const sizes = [];
  dsm.setTransport(async (q) => {
    if (q.method === 'login') return json({ success: true, data: { sid: 'S' } });
    sizes.push(q.size);
    return jpeg;
  });
  const got = await thumbs.thumb({ id: idOf(p), large: true });
  assert.equal(Buffer.from(got.jpeg, 'base64').length, jpeg.body.length);
  assert.deepEqual(sizes, ['large']);
  assert.equal(Buffer.from(db().prepare('SELECT thumb FROM topic_view WHERE path = ?').get(p).thumb).toString(), 'jpeg');
  assert.equal(thumbs.cached().pictures, 0);
});
