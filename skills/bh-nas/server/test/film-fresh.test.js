'use strict';
/** What goes wrong with the store: hanging files, deleted and replaced originals, an answer that does not come. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nas, db, dsm, shows, stored, deliver, prepare, Readable, jpeg, fake, holiday, asked, gone, changed, hangs, loadedPaths } = require('./film-speed-fixture.js');

const videos = require('../../../bh-faces/server/lib/videos.js');
videos.nextHeaders(); // creates its tables
const cache = require('../lib/film-cache.js');
const fresh = () => { fs.rmSync(cache.dir(), { recursive: true, force: true }); stored.reset(150); gone.clear(); changed.clear(); hangs.clear(); nas.infoHangs = false; nas.down = false; loadedPaths.length = 0; };

test('regression-haengende-datei: ein haengendes erstes Video und Foto halten die Nacht nicht an', async () => {
  fresh();
  db.exec("DELETE FROM video");
  const add = db.prepare("INSERT INTO video(path, album, source, size, mtime) VALUES (?, '/cloud/2024-08', 'icloud-test', 5000, 1724000000)");
  add.run('/cloud/2024-08/0-hangs.mov'); add.run('/cloud/2024-08/1-fine.mov');
  videos.setHeaderLimit(100);
  dsm.setOpener(async (p) => (p.path.includes('hangs') ? new Promise(() => {}) : Object.assign(Readable.from([Buffer.alloc(16)]), { statusCode: 206, headers: {} })));
  prepare.setWorker(null, ['headers', 'photos']);
  assert.deepEqual(await prepare.prepare(), { headers: 2 });
  const state = () => db.prepare('SELECT path, state, tries FROM video ORDER BY path').all().map((r) => [r.state, r.tries]);
  assert.deepEqual(state(), [[null, 1], [2, null]], 'the next one was read');
  await prepare.prepare(); await prepare.prepare();
  assert.deepEqual(state()[0], [2, 3], 'given up after three tries');
  // Photos: the first preferred one hangs, the others arrive; after three rounds it is left out.
  const select = require('../lib/film-select.js');
  const [part] = shows.everything();
  const [first] = select.choose(require('../lib/film-data.js').load({ type: 'event', parts: [part] }).photos, 45, select.seeded(1));
  hangs.add(first.path);
  const got = await prepare.prepare();
  assert.ok(got.photos >= 20, String(got.photos)); assert.equal(stored.has(first.path), false);
  for (let i = 0; i < 8; i++) if ((await prepare.prepare()).done) break;
  assert.equal(stored.hopeless(first.path), true);
  assert.deepEqual(await prepare.prepare(), { done: true });
  videos.setHeaderLimit();
});

test('Koepfe, die sich nicht lesen lassen, halten Clips und Fotos nicht auf', async () => {
  fresh();
  db.exec('UPDATE video SET state = NULL, tries = NULL');
  dsm.setOpener(async () => { throw new Error('weg'); });
  nas.down = true; // the header read fails and the Synology does not say it is there: not the video's fault
  prepare.setWorker(null, ['headers', 'photos']);
  const out = await prepare.prepare();
  assert.ok(out.photos > 0, JSON.stringify(out));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM video WHERE state IS NULL AND tries IS NULL').get().n, 2, 'nothing was counted');
  dsm.setOpener(async () => Object.assign(Readable.from([Buffer.alloc(16)]), { statusCode: 206, headers: {} }));
});

test('Geloeschte Fotos werden ersetzt, ersetzte neu geladen', async () => {
  fresh();
  dsm.setOpener(async () => Object.assign(Readable.from([jpeg(4000, 3000)]), { statusCode: 206, headers: {} }));
  const first = []; deliver.reset(fake(first, Array.from({ length: 60 }, (_, k) => ({ k }))));
  await deliver.start(holiday(), 3);
  for (let i = 0; i < 6; i++) await deliver.step('f1');
  await new Promise((r) => setTimeout(r, 50));
  const all = db.prepare("SELECT path FROM photo WHERE taken LIKE '2024:08%'").all().map((r) => r.path);
  const kept = all.filter(stored.has);
  assert.ok(kept.length >= 3);
  gone.add(kept[0]); changed.add(kept[1]);
  asked.length = 0; loadedPaths.length = 0;
  const sent = []; deliver.reset(fake(sent, Array.from({ length: 60 }, (_, k) => ({ k }))));
  await deliver.start(holiday(), 3);
  assert.equal(asked.length >= 1 && asked[0].length > 30, true, 'one question for all pictures');
  assert.equal(stored.has(kept[0]), false); assert.equal(stored.has(kept[1]), false, 'the replaced one is made again');
  assert.equal(stored.has(kept[2]), true);
  for (let i = 0; i < 40; i++) await deliver.step('f1');
  assert.equal(loadedPaths.includes(kept[0]), false, 'a deleted picture is not fetched again');
  assert.equal(sent.some((s) => s.route.endsWith('?missing=1')), false, 'another picture took its place');
});

test('Antwortet die Abfrage nicht, laeuft der Speicher und die Nacht holt die Pruefung nach', async () => {
  fresh();
  stored.put('/cloud/x.jpg', jpeg(100, 100));
  nas.infoHangs = true;
  const { check, recheck } = require('../lib/film-fresh.js');
  assert.equal((await check(['/cloud/x.jpg'], [], 50)).size, 0);
  assert.equal(stored.has('/cloud/x.jpg'), true);
  assert.deepEqual(stored.deferred().photos, ['/cloud/x.jpg']);
  nas.infoHangs = false; gone.add('/cloud/x.jpg');
  await recheck();
  assert.equal(stored.has('/cloud/x.jpg'), false); assert.deepEqual(stored.deferred().photos, []);
});

test('Auch ein Clip geht mit seinem Video', async () => {
  fresh();
  const { check } = require('../lib/film-fresh.js');
  // the third argument of the index is stale for a.mov (replaced before): what counts is what the Synology said then
  cache.put('/v/a.mov', 7, { clip: Buffer.from('x'), meta: { origin: [1, 5] } });
  for (const name of ['/v/b.mov', '/v/c.mov']) cache.put(name, 1, { clip: Buffer.from('x'), meta: { origin: [1, name === '/v/b.mov' ? 4 : 5] } });
  gone.add('/v/c.mov');
  await check([], ['/v/a.mov', '/v/b.mov', '/v/c.mov'], 1000);
  assert.deepEqual(['/v/a.mov', '/v/b.mov', '/v/c.mov'].map((v) => !!cache.get(v)), [true, false, false]);
});

test('Ein Start wartet auf das laufende Nachtfoto: nie drei Zugriffe zugleich', async () => {
  fresh();
  dsm.setOpener(async () => Object.assign(Readable.from([jpeg(4000, 3000)]), { statusCode: 206, headers: {} }));
  prepare.setWorker(null, ['photos']);
  nas.slow = 100; nas.most = 0;
  assert.deepEqual(await prepare.prepare(20), { working: true });
  const sent = []; deliver.reset(fake(sent, [{ k: 0 }, { k: 1 }]));
  await deliver.start(holiday(), 3);
  await deliver.step('f1'); await deliver.step('f1');
  assert.ok(nas.most <= 2, String(nas.most));
  nas.slow = 0;
});

test('Schreibfehler laesst keine halbe Datei zurueck', () => {
  fresh();
  const rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('voll'), { code: 'ENOSPC' }); };
  try { assert.equal(stored.put('/cloud/y.jpg', jpeg(100, 100)), false); } finally { fs.renameSync = rename; }
  assert.equal(fs.readdirSync(stored.dir()).filter((n) => n.endsWith('.tmp')).length, 0);
});

test('Ein haengender Videostrom wird gezaehlt, die Nacht geht weiter', async () => {
  fresh();
  dsm.setOpener(async () => { throw new Error('Synology antwortet nicht'); });
  db.exec('DELETE FROM video');
  db.prepare("INSERT INTO video(path, album, source, size, mtime, taken, duration, state) VALUES ('/cloud/2024-08/h.mov', '/cloud/2024-08', 'icloud-test', 5000, 1724000000, '2024:08:02 10:00:00', 10, 1)").run();
  prepare.setWorker({ drop: async () => {} }, ['clip']);
  for (let i = 0; i < 3; i++) assert.deepEqual(await prepare.prepare(), { failed: true });
  assert.equal(cache.failed('/cloud/2024-08/h.mov'), true);
  assert.deepEqual(await prepare.prepare(), { done: true });
});

test('regression-hidden-while-playing: wer im laufenden Film verborgen wird, erscheint nicht mehr', async () => {
  fresh();
  dsm.setOpener(async () => Object.assign(Readable.from([jpeg(4000, 3000)]), { statusCode: 206, headers: {} }));
  db.exec("CREATE TABLE IF NOT EXISTS person (id INTEGER PRIMARY KEY, name TEXT, birth_year INTEGER, hidden INTEGER DEFAULT 0, created_at TEXT); CREATE TABLE IF NOT EXISTS person_photo (photo TEXT, person INTEGER)");
  const sent = []; deliver.reset(fake(sent, [{ k: 0 }, { k: 1 }]));
  await deliver.start(holiday(), 3);
  await deliver.step('f1');
  const put = () => sent.filter((s) => s.method === 'PUT');
  assert.ok(put()[0].body, 'shown before');
  db.exec("INSERT INTO person(id, name, hidden, created_at) VALUES (9, 'Ada', 1, ''); INSERT INTO person_photo SELECT path, 9 FROM photo");
  try {
    await deliver.step('f1');
    assert.match(put()[1].route, /missing=1$/);
    assert.equal(put()[1].body, undefined);
  } finally { db.exec('DELETE FROM person_photo WHERE person = 9; DELETE FROM person WHERE id = 9'); }
});
