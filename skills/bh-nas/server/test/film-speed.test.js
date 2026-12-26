'use strict';
/** Pictures for phone films: stored once on the disk, sizes remembered, two at a time, and a film a slow Synology can feed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nas, dir, db, dsm, shows, stored, pace, deliver, prepare, Readable, jpeg, fake, holiday, fits } = require('./film-speed-fixture.js');
const photos = require('../lib/photos.js');

test('Ein Bild wird einmal geholt und verkleinert, danach von der Platte, mit Rechten wie die Clips', async () => {
  const first = await stored.load('/cloud/a.jpg');
  assert.deepEqual(fits, ['film']); assert.equal(nas.downloads, 1);
  assert.deepEqual(await stored.load('/cloud/a.jpg'), first);
  assert.equal(nas.downloads, 1);
  const [file] = fs.readdirSync(stored.dir()).filter((n) => n.endsWith('.jpg'));
  assert.equal(fs.statSync(path.join(stored.dir(), file)).mode & 0o777, 0o600);
  stored.reset();
  assert.deepEqual(stored.size('/cloud/a.jpg'), { width: 1440, height: 1080 }, 'remembered on the disk');
  assert.equal(stored.put('/cloud/big.jpg', jpeg(4000, 3000)), false, 'what was not shrunk is not kept');
});

test('Eigene Grenze: die aeltesten Bilder fliegen zuerst', async () => {
  fs.rmSync(stored.dir(), { recursive: true, force: true }); stored.reset();
  process.env.BH_PHOTO_CACHE_BYTES = '3000';
  for (const [i, name] of ['/a', '/b', '/c'].entries()) {
    stored.put(name, jpeg(100, 100, 1200));
    for (const f of fs.readdirSync(stored.dir())) if (f.endsWith('.jpg') && fs.statSync(path.join(stored.dir(), f)).mtimeMs > Date.now() - 1000) fs.utimesSync(path.join(stored.dir(), f), new Date(0), new Date(1000 * (i + 1)));
  }
  delete process.env.BH_PHOTO_CACHE_BYTES;
  assert.deepEqual(['/a', '/b', '/c'].map(stored.has), [false, true, true]);
});

test('Masse werden nur einmal gelesen und das Lesen haelt den Start hoechstens fuer die Frist auf', async () => {
  const list = [{ path: '/m/1' }, { path: '/m/2' }, { path: '/m/3', width: 4, height: 3 }];
  await stored.measure(list, 1000);
  assert.equal(nas.headerReads, 2); assert.equal(list[0].width, 4000);
  const again = [{ path: '/m/1' }];
  await stored.measure(again, 1000);
  assert.equal(nas.headerReads, 2); assert.equal(again[0].height, 3000);
  const real = dsm.openFile;
  dsm.setOpener(() => new Promise(() => {}));
  const before = Date.now();
  await stored.measure([{ path: '/m/9' }], 100);
  assert.ok(Date.now() - before < 1000); assert.ok(real);
  dsm.setOpener(async () => Object.assign(Readable.from([jpeg(4000, 3000)]), { statusCode: 206, headers: { 'content-type': 'image/jpeg' } }));
});

/** Seconds at which each scene's pictures are there, with two loads side by side, against when it is due. */
function lateness(film, perPicture) {
  const bpm = film.music?.bpm; const seen = new Set(); let ready = 0; let start = null; let played = 0; let worst = 0;
  for (const scene of film.scenes) {
    for (const k of scene.media) if (!seen.has(k)) { seen.add(k); ready += perPicture; }
    start ??= ready;
    worst = Math.max(worst, ready - start - played);
    played += scene.beats * (bpm ? 60 / bpm : 1);
  }
  return worst;
}

test('Langsame Synology (5 und 10 s je Bild): weniger Bilder, laengere Szenen, der Film laeuft durch', async () => {
  fs.rmSync(stored.dir(), { recursive: true, force: true }); stored.reset();
  const made = async (loadMs) => { stored.reset(); fs.rmSync(stored.dir(), { recursive: true, force: true }); stored.record(loadMs); const sent = []; deliver.reset(fake(sent, [])); await deliver.start(holiday(), 3); return sent.find((s) => s.method === 'POST').json.film; };
  const quick = await made(500); const five = await made(5000); const ten = await made(10_000);
  // Two pictures are loaded side by side: 5 s each arrive every 2.5 to 3.25 s.
  assert.equal(lateness(five, 5 * 0.65), 0, 'every picture is there when its scene is due');
  assert.ok(ten.media.length < quick.media.length, `${ten.media.length} < ${quick.media.length}`);
  assert.equal(lateness(ten, 10 * 0.65), 0);
  assert.ok(lateness(quick, 10 * 0.65) > 0, 'the full film would have stalled');
  assert.ok(ten.seconds >= 60 && ten.scenes.every((s) => s.beats >= 3), String(ten.seconds));
  assert.equal(pace.onTime(quick, quick.media.map(() => ({ type: 'photo', path: '/x' })), { loadS: 5, stored: () => true }), true, 'stored pictures are never late');
});

test('Vorladen: das naechste Bild kommt, waehrend das vorige weitergegeben wird, nie mehr als zwei zugleich', async () => {
  fs.rmSync(stored.dir(), { recursive: true, force: true }); stored.reset();
  const sent = []; deliver.reset(fake(sent, [{ k: 0 }, { k: 1 }, { k: 2 }, { k: 3 }]));
  nas.slow = 40; nas.most = 0; nas.downloads = 0;
  await deliver.start(holiday(), 3);
  for (let i = 0; i < 4; i++) assert.deepEqual(await deliver.step('f1'), { delivered: true });
  assert.equal(nas.most, 2);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(nas.downloads, 5, 'four delivered, one ahead, none twice');
  nas.slow = 0;
});

test('Nachts: die Bilder, die ein Film zuerst nimmt, liegen danach bereit und werden beim Start bevorzugt', async () => {
  fs.rmSync(stored.dir(), { recursive: true, force: true }); stored.reset();
  prepare.setWorker(null, ['photos']);
  const first = await prepare.prepare();
  assert.ok(first.photos >= 20 && first.photos <= 40, String(first.photos));
  for (let i = 0; i < 6; i++) if ((await prepare.prepare()).done) break;
  assert.deepEqual(await prepare.prepare(), { done: true });
  nas.downloads = 0;
  const sent = []; deliver.reset(fake(sent, Array.from({ length: 12 }, (_, k) => ({ k }))));
  await deliver.start(holiday(), 11);
  for (let i = 0; i < 12; i++) await deliver.step('f1');
  assert.ok(nas.downloads <= 3, `mostly from the disk: ${nas.downloads}`);
});

test('Nachts zuerst die Videokoepfe der Alben, die zu Ereignissen gehoeren', async () => {
  require('../../../bh-faces/server/lib/videos.js').nextHeaders(); // creates its tables
  const add = db.prepare("INSERT INTO video(path, album, source, size, mtime) VALUES (?, ?, 'icloud-test', 5000, 0)");
  add.run('/cloud/2024-08/a.mov', '/cloud/2024-08'); add.run('/cloud/1999-01/b.mov', '/cloud/1999-01');
  prepare.setWorker(null, ['headers']);
  assert.deepEqual(await prepare.prepare(), { headers: 1 });
  assert.deepEqual(await prepare.prepare(), { done: true });
  const read = db.prepare('SELECT path FROM video WHERE state IS NOT NULL').all().map((r) => r.path);
  assert.deepEqual(read, ['/cloud/2024-08/a.mov'], 'the other album waits for the index');
});
