'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mov, opener } = require('../../../bh-nas/server/test/mp4-fixture.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'videos-'));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db');
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const dsm = require('../../../bh-nas/server/lib/dsm.js');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');

const KB = 1024; const A = '/Bilder/2024_08 Meer';
const entry = (name, size, mtime = 1_722_600_000) => ({ name, isdir: false, additional: { size, time: { mtime } } });
const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
const files = [entry('IMG_1.HEIC', 900 * KB), entry('IMG_1_HEVC.MOV', 2000 * KB), entry('IMG_2.JPG', 900 * KB), entry('IMG_2.MOV', 9000 * KB), entry('VID_3.mp4', 9000 * KB), entry('tiny.mov', 1 * KB), entry('old.avi', 9000 * KB)];
const headers = { [`${A}/IMG_1_HEVC.MOV`]: mov(3), [`${A}/IMG_2.MOV`]: mov(30), [`${A}/VID_3.mp4`]: Buffer.from('not a video header at all') };
dsm.setTransport(async (p) => {
  if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
  if (p.api === 'SYNO.FileStation.Download') return { type: 'image/jpeg', body: Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 0x0B, 0xB8, 0x0F, 0xA0, 3]), truncated: false };
  if (p.folder_path === '/Bilder') return json({ success: true, data: { files: [{ name: '2024_08 Meer', path: A, isdir: true, additional: { time: { mtime: 9 } } }] } });
  return json({ success: true, data: { files: files.map((f) => ({ ...f, path: `${p.folder_path}/${f.name}` })) } });
});
dsm.setOpener(opener(headers));
const rows = () => store.open().prepare('SELECT path, live_of, taken, duration, state FROM video ORDER BY path').all().map((r) => ({ ...r, path: r.path.split('/').pop(), live_of: r.live_of && r.live_of.split('/').pop() }));
indexer.setAnalyzer(async (body, type, { faces } = {}) => ({ faces: [], phash: '', look: { sharp: 210, light: 120, paper: 0.2 }, width: faces ? 1280 : undefined, height: 960 }));

test('Videos werden beim Lesen des Albums erfasst, Live-Bilder ihrem Foto zugeordnet, der Kopf danach gelesen', async () => {
  await indexer.step(); // the album
  assert.deepEqual(rows().map((r) => r.path), ['IMG_1_HEVC.MOV', 'IMG_2.MOV', 'VID_3.mp4']);
  await indexer.step(); await indexer.step(); // the two pictures come first
  assert.deepEqual(await indexer.step(), { videos: 3 });
  const [live, long, odd] = rows();
  assert.deepEqual(live, { path: 'IMG_1_HEVC.MOV', live_of: 'IMG_1.HEIC', taken: '2024:08:02 11:30:00', duration: 3, state: 1 });
  assert.equal(long.live_of, null, 'thirty seconds are a video, not a live picture'); assert.equal(long.duration, 30);
  assert.equal(odd.state, 2); assert.equal(odd.taken, '2024:08:02 14:00:00', 'without a header the file date in Berlin time');
  assert.deepEqual(store.open().prepare('SELECT DISTINCT psharp, plight, paper, width FROM photo').all().map((r) => ({ ...r })), [{ psharp: 210, plight: 120, paper: 0.2, width: 1280 }]);
  assert.equal((await indexer.step()).places, 2);
  assert.deepEqual(await indexer.step(), { done: true });
});

test('Schon gelesene Alben werden einmal fuer Videos nachgelesen, fehlende Bildmasse nachgetragen', async () => {
  store.open().exec('DELETE FROM video; DELETE FROM video_album; UPDATE photo SET width = NULL, height = NULL');
  assert.deepEqual(await indexer.step(), { videoAlbum: '2024_08 Meer', videos: 3 });
  assert.deepEqual(await indexer.step(), { videos: 3 });
  assert.equal((await indexer.step()).places, 2);
  assert.equal(store.open().prepare('SELECT width FROM photo LIMIT 1').get().width, 4000);
  assert.deepEqual(await indexer.step(), { done: true });
});
