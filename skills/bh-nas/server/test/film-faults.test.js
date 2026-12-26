'use strict';
/** What goes wrong: two starts, slow or missing Synology, broken cuts, full disk, copies, locked index. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { mov, opener } = require('./mp4-fixture.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-faults-'));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'photos' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
fs.writeFileSync(path.join(dir, 'places.tsv'), 'Musterstadt\t52.5\t13.4\tDE\nMeerort\t43.5\t16.4\tHR\n');

const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT, sort TEXT, source TEXT);
CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT, size INTEGER, status TEXT, kind TEXT, taken TEXT, pixels INTEGER, face_count INTEGER, lat REAL, lon REAL, alt REAL, twin_of TEXT, phash TEXT, width INTEGER, height INTEGER, psharp REAL, plight REAL, paper REAL);
CREATE TABLE face (photo TEXT, box TEXT, score REAL, sharpness REAL, fingerprint BLOB);
CREATE TABLE video (path TEXT PRIMARY KEY, album TEXT, source TEXT, size INTEGER, mtime INTEGER, live_of TEXT, taken TEXT, duration REAL, state INTEGER);`);
let no = 0;
const photo = (day, [lat, lon], size = [4000, 3000]) => {
  no++; const a = `/cloud/${day.slice(0, 7)}`; db.prepare('INSERT OR IGNORE INTO album VALUES (?, ?, ?, ?)').run(a, day.slice(0, 7), day.slice(0, 7).replace('-', ''), 'icloud-test');
  db.prepare("INSERT INTO photo VALUES (?, ?, ?, 'done', 'jpeg', ?, 12000000, 0, ?, ?, 5, NULL, ?, ?, ?, 200, 120, 0.1)")
    .run(`${a}/IMG_${no}.JPG`, a, 500_000 + no, `${day.replace(/-/g, ':')} ${String(8 + (no % 12)).padStart(2, '0')}:00:00`, lat, lon, (BigInt(no) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'), ...size);
};
for (let d = 1; d <= 28; d++) photo(`2024-05-${String(d).padStart(2, '0')}`, [52.52, 13.41]);
// Half of the holiday pictures have no size yet.
for (let d = 1; d <= 6; d++) for (let i = 0; i < 16; i++) photo(`2024-08-0${d}`, [43.51, 16.44], i % 2 ? [null, null] : [4000, 3000]);
const files = {};
const video = (p, taken, duration, size) => {
  files[p] = mov(12);
  db.prepare('INSERT INTO video VALUES (?, ?, ?, ?, 0, NULL, ?, ?, 1)').run(p, '/cloud/2024-08', 'icloud-test', size || files[p].length, taken, duration);
};
video('/cloud/2024-08/IMG_800.MOV', '2024:08:02 10:00:00', 12);
video('/cloud/2024-08/COPY_800.MOV', '2024:08:02 10:00:00', 12);
video('/cloud/2024-08/ScreenRecording_1.mp4', '2024:08:03 10:00:00', 30, 900);

const dsm = require('../lib/dsm.js');
const shows = require('../lib/photo-shows.js');
const cache = require('../lib/film-cache.js');
const data = require('../lib/film-data.js');
const deliver = require('../lib/film-deliver.js');
const prepare = require('../lib/film-prepare.js');
const { topicFilter } = require('../lib/photo-topics.js');

const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
dsm.setTransport(async (p) => (p.method === 'login' ? json({ success: true, data: { sid: 'S' } }) : { type: 'image/jpeg', body: Buffer.from([0xFF, 0xD8, 1]), truncated: false }));
dsm.setOpener(opener(files));
const holiday = () => shows.list().find((s) => s.type === 'event' && s.kind === 'summer').id;
const fake = (sent, extra = {}) => async (method, route, body = {}) => {
  sent.push({ method, route, ...body });
  if (method === 'POST') return { id: `f${sent.length}` };
  if (route.startsWith('/screen-film/wish')) return { silent: !!extra.silent };
  return method === 'GET' ? extra.next.shift() : {};
};
const posts = (sent) => sent.filter((s) => s.method === 'POST');

test('Kopien und Bildschirmaufnahmen kommen nicht in den Film', () => {
  const [event] = shows.find(holiday()).parts;
  const videos = data.videosOf(event, data.snapshot());
  assert.equal(videos.length, 1); assert.match(videos[0].path, /800\.MOV$/);
});

test('Zwei Starts: nur der neue kuendigt an, auch wenn der alte spaeter fertig wird', async () => {
  const sent = []; let release; const gate = new Promise((r) => { release = r; }); let first = true;
  deliver.reset(fake(sent));
  const real = opener(files);
  dsm.setOpener(async (...a) => { if (first) { first = false; await gate; } return real(...a); });
  const old = deliver.start(holiday(), 1);
  await new Promise((r) => setTimeout(r, 20));
  const made = await deliver.start(holiday(), 2);
  release();
  assert.deepEqual(await old, { stale: true });
  assert.equal(posts(sent).length, 1); assert.ok(made.film);
  dsm.setOpener(real);
});

test('Zu langsam: nach der Frist heisst es nicht erreichbar, und dabei bleibt es', async () => {
  const sent = []; let release; const gate = new Promise((r) => { release = r; });
  deliver.reset(fake(sent), 60);
  const real = opener(files);
  dsm.setOpener(async (...a) => { await gate; return real(...a); });
  assert.deepEqual(await deliver.start(holiday(), 1), { error: 'unreachable' });
  release(); await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(posts(sent).map((p) => p.json.error), ['unreachable']);
  dsm.setOpener(real);
});

test('Ohne Musik, unbekannte Masse, Beenden, Pause haelt den Schnitt fern', async () => {
  const sent = [];
  deliver.reset(fake(sent, { silent: true, next: [{ k: null, age: 1000 }, { k: null, age: 21 * 60_000 }] }));
  const made = await deliver.start(holiday(), 3);
  const { film } = posts(sent)[0].json;
  assert.equal(film.music, null); assert.equal(film.silent, true);
  assert.ok(film.media.filter((m) => m.type === 'photo' && !m.w).length <= 5, 'others with a known size are chosen');
  assert.deepEqual(await deliver.step(made.film), { idle: true, active: true });
  assert.equal(deliver.busy(), true);
  assert.deepEqual(await deliver.step(made.film), { idle: true });
  assert.deepEqual(await deliver.start('stop'), { stopped: true });
  assert.equal(deliver.busy(), false);
  assert.deepEqual(await deliver.step(made.film), { done: true });
});

test('Ein abbrechender Schnitt wird nach drei Versuchen zurueckgestellt, volle Platte und Ausfall nicht', async () => {
  let code = 'ECONNRESET';
  prepare.setWorker({ put: async (job, at, size, body) => { if (!Buffer.isBuffer(body)) for await (const c of body) assert.ok(c); }, clip: async () => { throw Object.assign(new Error('weg'), { code }); }, drop: async () => {} }, ['clip']);
  for (const other of ['ENOSPC', 'ECONNREFUSED', 'BUSY', 'ENOSPC']) { code = other; await assert.rejects(prepare.prepare(), /weg/); }
  code = 'ECONNRESET';
  await assert.rejects(prepare.prepare(), /weg/); await assert.rejects(prepare.prepare(), /weg/);
  assert.deepEqual(await prepare.prepare(), { failed: true });
  assert.deepEqual(await prepare.prepare(), { done: true }, 'the copy of a given up video is another file, the recording none');
});

test('Zu wenig Platz: es wird gar nicht erst geschnitten', async () => {
  process.env.BH_FILM_FREE_BYTES = String(2 ** 62);
  assert.equal(cache.room(), false);
  assert.deepEqual(await prepare.prepare(), { paused: true });
  delete process.env.BH_FILM_FREE_BYTES;
});

test('Ohne Bereichsabruf bleibt der Anfang der Datei nutzbar', async () => {
  dsm.setOpener(opener(files, { ranges: false }));
  const name = Object.keys(files)[0];
  assert.deepEqual(await dsm.readRange(name, 0, 16), files[name].subarray(0, 16));
  assert.equal(await dsm.readRange(name, 100, 16), null);
  dsm.setOpener(opener(files));
});

test('Themen: fehlende Tabelle ist in Ordnung, ein gesperrter Index laesst nichts durch', () => {
  assert.equal(topicFilter()('/a.jpg'), true);
  fs.writeFileSync(path.join(dir, 'broken.db'), 'not a database at all, not a database at all');
  fs.renameSync(path.join(dir, 'faces.db'), path.join(dir, 'kept.db'));
  fs.renameSync(path.join(dir, 'broken.db'), path.join(dir, 'faces.db'));
  assert.throws(() => topicFilter());
  fs.renameSync(path.join(dir, 'kept.db'), path.join(dir, 'faces.db'));
});
