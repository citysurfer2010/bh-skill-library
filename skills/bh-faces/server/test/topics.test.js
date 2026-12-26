'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topics-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db');
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const dsm = require('../../../bh-nas/server/lib/dsm.js');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');
const score = require('../lib/topic-score.js');
const rules = require('../lib/topic-rules.js');
const vectors = require('../lib/topic-vectors.json');
const topics = require('../lib/topic-store.js');
const review = require('../lib/topic-review.js');
const run = require('../lib/topic-run.js');
const { db } = require('../lib/topic-db.js');

// A picture that looks exactly like one class of words.
const vecOf = (name) => vectors.classes.find((c) => c.name === name).vec;
const viewOf = (name) => ({ vec: vecOf(name), preview: Buffer.from('jpeg').toString('base64') });
const face = { box: [0.3, 0.3, 0.2, 0.3], score: 0.95, sharpness: 50, fingerprint: Buffer.alloc(512).toString('base64'), crop: null };
const reset = () => { store.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(process.env.BH_FACES_DB + s, { force: true }); };

function add(name, cls, { taken = '2026:03:04 10:00:00', faces = [], kind = 'jpeg', source = 'bilder', album = '/Bilder/2026 A' } = {}) {
  store.upsertAlbum({ path: album, name: '2026 A', sort: '202601', mtime: 1, source });
  const p = `${album}/${name}`;
  store.addPhoto({ path: album, source }, { path: p, additional: { size: 500_000 + name.length * 7 + Math.floor(Math.random() * 1e6) } }, kind);
  store.saveResult(p, { taken, faces });
  if (cls) topics.record(p, { view: viewOf(cls) });
  return p;
}
const topicOf = (p) => db().prepare('SELECT topic, set_by FROM photo_topic WHERE path = ?').get(p);

test('Einzelbild: Baustelle, Dokument, Urlaub; mit deutlichem Gesicht nie beruflich', () => {
  const one = (cls, faces = []) => {
    const f = score.facesOf(faces);
    return rules.alone({ faces: f, weighted: score.weigh(score.shares(score.unpack(Buffer.from(vecOf(cls), 'base64'))), { faces: f, taken: '2026:03:04 10:00:00' }) }).topic;
  };
  assert.equal(one('construction'), 'work');
  assert.equal(one('receipt'), 'paper');
  assert.equal(one('oldtown'), 'private');
  assert.equal(one('holidayhome'), 'private');
  assert.notEqual(one('construction', [face]), 'work');
});

test('Serie: unsicheres Bild folgt den Objektfotos, mit Familie bleibt es privat', () => {
  const at = (n, weighted, faces = { clear: false }) => ({ path: n, taken: `2026:03:04 10:0${n}:00`, weighted, faces });
  const sure = { work: 0.95, paper: 0, private: 0.05 }; const vague = { work: 0.55, paper: 0.05, private: 0.4 };
  const work = [1, 2, 3].map((n) => at(n, sure));
  assert.equal(rules.decide(at(4, vague), { neighbours: work }).topic, 'work');
  assert.equal(rules.decide(at(4, vague), { neighbours: [...work, at(5, { work: 0, paper: 0, private: 1 }, { clear: true })] }).topic, 'private');
  assert.equal(rules.decide(at(4, vague)).topic, 'unsure');
  assert.equal(rules.isNeighbour({ path: 'a', taken: '2026:03:04 10:00:00', lat: 50, lon: 8 }, { path: 'b', taken: '2026:03:04 10:30:00', lat: 50.1, lon: 8 }), false);
});

test('Entscheidung einer Person bleibt, gilt als Beispiel und laesst sich zuruecknehmen', () => {
  reset();
  const a = add('a.jpg', 'construction'); const b = add('b.jpg', 'construction', { taken: '2026:03:04 15:00:00' });
  const other = add('c.jpg', 'construction', { taken: '2026:03:05 10:00:00' });
  assert.equal(topicOf(b).topic, 'work');
  const id = review.list({ view: 'work' }).items.find((i) => i.time === '10:00' && i.day === '2026-03-04').id;
  const done = review.choose({ topic: 'private', ids: [id] });
  assert.equal(done.changed, 1); assert.equal(done.also, 1);
  assert.deepEqual({ ...topicOf(a) }, { topic: 'private', set_by: 'person' });
  assert.equal(topicOf(b).topic, 'private', 'same day, same picture: the example counts');
  assert.equal(topicOf(other).topic, 'work');
  topics.record(a, { view: viewOf('construction') });
  assert.equal(topicOf(a).topic, 'private', 'never overwritten automatically');
  assert.deepEqual(review.undo({ undo: done.undo }), { restored: 1 });
  assert.equal(topicOf(a).topic, 'work'); assert.equal(topicOf(b).topic, 'work');
  assert.throws(() => review.undo({ undo: done.undo }), /nicht mehr/);
});

test('Ganzer Tag, Liste nach Monaten, Zahlen ohne Pfade', () => {
  reset();
  add('a.jpg', 'construction'); add('b.jpg', 'boiler', { taken: '2026:03:04 18:00:00' }); add('c.jpg', 'receipt', { taken: '2026:02:01 10:00:00', kind: 'png' });
  const list = review.list({ view: 'work' });
  assert.deepEqual(list.months.map((m) => ({ ...m })), [{ month: '2026-03', count: 2 }]);
  assert.ok(!JSON.stringify(list).includes('/Bilder'));
  assert.equal(review.choose({ topic: 'private', day: '2026-03-04', view: 'work' }).changed, 2);
  const s = review.status();
  assert.equal(s.topics.paper, 1); assert.equal(s.topics.private, 2); assert.equal(s.byPerson, 2); assert.equal(s.open, 0);
  assert.throws(() => review.choose({ topic: 'x', ids: ['1'] }), /Art/);
  assert.throws(() => review.list({ view: 'all' }), /Ansicht/);
});

test('Nachlauf: Vorschaubild der Synology, Hash-Nachtrag laedt nur einmal, ohne Modell Pause; Videos folgen', async () => {
  reset();
  const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
  const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.alloc(5000)]);
  const calls = [];
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    calls.push(p.api.split('.').pop());
    return { type: 'image/jpeg', body: jpeg, truncated: false };
  });
  const a = add('a.jpg', null); const b = add('b.jpg', null, { source: 'icloud-test', album: '/photo/M/2026-03' });
  db().prepare('UPDATE photo SET phash = NULL WHERE path = ?').run(b);
  // The album list is fresh, places and video data are read: nothing else waits.
  const quiet = () => {
    store.setMeta('albumsAt', Date.now());
    db().prepare('UPDATE album SET scanned_mtime = mtime').run();
    db().prepare('UPDATE photo SET place_state = 0, width = 1').run();
    require('../lib/videos.js').nextAlbum(); // creates the video tables
    db().prepare('INSERT OR REPLACE INTO video_album(path, mtime) SELECT path, mtime FROM album').run();
  };
  quiet();
  indexer.setAnalyzer(async (_b, _t, o) => ({ faces: [], phash: '', view: viewOf(o.faces ? 'family' : 'construction') }));
  // The phone picture first: it has no hash yet, so the whole file is loaded once for hash and view.
  assert.deepEqual(await run.step(), { hashed: true });
  assert.deepEqual(calls, ['Download']);
  assert.deepEqual(await run.step(), { topic: 1 });
  assert.deepEqual(calls, ['Download', 'Thumb']);
  assert.equal(topicOf(a).topic, 'work');
  db().prepare("INSERT INTO video(path, album, source, size, taken, live_of, state) VALUES(?, ?, 'bilder', 1, ?, ?, 1)").run('/Bilder/2026 A/a.mov', '/Bilder/2026 A', '2026:03:04 10:00:00', a);
  assert.deepEqual(await run.step(), { topicVideos: 1 });
  assert.equal(topicOf('/Bilder/2026 A/a.mov').topic, 'work');

  const c = add('c.jpg', null);
  db().prepare("UPDATE photo SET phash = '' WHERE path = ?").run(c);
  quiet();
  indexer.setAnalyzer(async () => ({ faces: [] }));
  assert.deepEqual(await run.step(), { topicUnavailable: true });
  assert.equal(review.status().modelMissing, true);
});

test('Ansicht Privat: ohne Gesicht und am ehesten beruflich zuerst, eine Seite je Aufruf', () => {
  reset();
  add('family.jpg', 'family', { faces: [face] }); add('view.jpg', 'landscape', { taken: '2026:03:04 12:00:00' });
  // Missed work: looks a bit like a building, but was judged private.
  const mix = score.unpack(Buffer.from(vecOf('landscape'), 'base64')); const other = score.unpack(Buffer.from(vecOf('facade'), 'base64'));
  const bytes = Buffer.alloc(1024); mix.forEach((x, i) => bytes.writeInt16LE(Math.round((x * 0.6 + other[i] * 0.4) * 32767), i * 2));
  const missed = add('missed.jpg', null, { taken: '2026:03:04 09:00:00' });
  topics.record(missed, { view: { vec: bytes.toString('base64') } });
  db().prepare("UPDATE photo_topic SET topic = 'private', score = 0.6").run();
  const list = review.list({ view: 'private' });
  assert.deepEqual(list.items.map((i) => i.time), ['09:00', '12:00', '10:00']);
  assert.equal(list.pageSize, 60);
  for (let i = 0; i < 70; i++) add(`v${i}.jpg`, 'landscape', { taken: '2026:03:06 10:00:00' });
  assert.equal(review.list({ view: 'private' }).items.length, 60);
  assert.equal(review.list({ view: 'private', offset: 60 }).items.length, 13);
  assert.equal(review.choose({ topic: 'work', ids: [list.items[0].id] }).changed, 1);
  assert.equal(topicOf(missed).topic, 'work');
});

test('Vorschau privater Bilder: erst beim Ansehen, nicht gespeichert, kleiner Zwischenspeicher', async () => {
  reset();
  const thumbs = require('../lib/topic-thumb.js');
  const { idOf } = require('../lib/topic-db.js');
  thumbs.reset();
  const a = add('a.jpg', 'family'); const b = add('b.jpg', 'family', { taken: '2026:04:01 10:00:00' });
  const stored = (p) => db().prepare('SELECT thumb FROM topic_view WHERE path = ?').get(p).thumb;
  assert.equal(stored(a), null);
  const calls = [];
  const small = Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.alloc(5000)]);
  let preview = true;
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return { type: 'application/json', truncated: false, body: Buffer.from('{"success":true,"data":{"sid":"S"}}') };
    calls.push(p.api.split('.').pop() + (p.size ? `:${p.size}` : ''));
    if (p.api === 'SYNO.FileStation.Thumb' && !preview) return { type: 'application/json', truncated: false, body: Buffer.from('{"success":false,"error":{"code":408}}') };
    return { type: 'image/jpeg', truncated: false, body: small };
  });
  const got = await Promise.all([thumbs.thumb({ id: idOf(a) }), thumbs.thumb({ id: idOf(a) })]);
  assert.equal(got[0].jpeg, small.toString('base64'));
  assert.deepEqual(calls, ['Thumb:medium'], 'one fetch, the second comes from the cache');
  assert.equal(stored(a), null, 'private previews are not kept');
  preview = false; indexer.setAnalyzer(async () => ({ view: viewOf('family') }));
  assert.equal(Buffer.from((await thumbs.thumb({ id: idOf(b) })).jpeg, 'base64').toString(), 'jpeg');
  assert.deepEqual(calls.slice(1), ['Thumb:medium', 'Download']);
  // No longer private: the preview is kept from the next look on.
  thumbs.reset();
  review.choose({ topic: 'work', ids: [idOf(a)] });
  preview = true; await thumbs.thumb({ id: idOf(a) });
  assert.equal(stored(a).length, small.length);
  assert.ok(thumbs.cached().bytes <= thumbs.CACHE_BYTES);
  await assert.rejects(thumbs.thumb({ id: 'nix' }), /gibt es nicht/);
});
