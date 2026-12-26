'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { mov, opener } = require('./mp4-fixture.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-'));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'photos' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
fs.writeFileSync(path.join(dir, 'places.tsv'), 'Musterdorf\t46.97\t11.01\tAT\nMusterstadt\t52.5\t13.4\tDE\nMeerort\t43.5\t16.4\tHR\n');
const HOME = [52.52, 13.41, 40]; const SEA = [43.51, 16.44, 5]; const SITE = [48.1, 11.6, 500];

const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT, sort TEXT, source TEXT);
CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT, size INTEGER, status TEXT, kind TEXT, taken TEXT, pixels INTEGER, face_count INTEGER, lat REAL, lon REAL, alt REAL, twin_of TEXT, phash TEXT, width INTEGER, height INTEGER, psharp REAL, plight REAL, paper REAL);
CREATE TABLE face (photo TEXT, box TEXT, score REAL, sharpness REAL, fingerprint BLOB);
CREATE TABLE video (path TEXT PRIMARY KEY, album TEXT, source TEXT, size INTEGER, mtime INTEGER, live_of TEXT, taken TEXT, duration REAL, state INTEGER);`);
let no = 0;
function album(month) { const p = `/cloud/${month}`; db.prepare('INSERT OR IGNORE INTO album VALUES (?, ?, ?, ?)').run(p, month, month.replace('-', ''), 'icloud-test'); return p; }
function photo(day, [lat, lon, alt], faces = 1, extra = {}) {
  no++; const a = album(day.slice(0, 7)); const p = `${a}/IMG_${no}.JPG`;
  const x = { width: 4000, height: 3000, hash: (BigInt(no) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'), ...extra };
  db.prepare('INSERT INTO photo VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 200, 120, 0.1)')
    .run(p, a, 500_000 + no, 'done', 'jpeg', `${day.replace(/-/g, ':')} ${String(8 + (no % 12)).padStart(2, '0')}:${String(no % 60).padStart(2, '0')}:00`, 12e6, faces, lat, lon, alt, x.hash, x.width, x.height);
  const fingerprint = Buffer.from(new Float32Array(Array.from({ length: 128 }, (_, i) => Math.sin((no % 5 + 1) * (i + 1)))).buffer);
  for (let f = 0; f < faces; f++) db.prepare('INSERT INTO face VALUES (?, ?, 0.9, 120, ?)').run(p, JSON.stringify([0.2 + f * 0.2, 0.3, 0.1, 0.15]), fingerprint);
  return p;
}
const topic = (p, name) => db.prepare('INSERT OR REPLACE INTO photo_topic VALUES (?, ?, 1, ?)').run(p, name, 'auto');
for (const year of [2023, 2024]) {
  for (let d = 1; d <= 28; d++) photo(`${year}-05-${String(d).padStart(2, '0')}`, HOME);
  for (let d = 1; d <= 6; d++) for (let i = 0; i < 12; i++) photo(`${year}-08-0${d}`, SEA, i % 3, i % 4 === 1 ? { width: 3000, height: 4000 } : {});
}
// A working day on a building site, far from home.
const site = [];
for (const d of ['10', '11', '12']) for (let i = 0; i < 10; i++) site.push(photo(`2024-03-${d}`, SITE, 0));
const CLIP = '/cloud/2024-08/IMG_900.MOV'; const LIVE = '/cloud/2024-08/IMG_901.MOV';
const files = { [CLIP]: mov(12), [LIVE]: mov(2, { created: '2024-08-03T10:00:00+0200' }) };
const still = db.prepare("SELECT path FROM photo WHERE taken LIKE '2024:08:05%' AND face_count > 0 LIMIT 1").get().path;
for (const [p, live, duration] of [[CLIP, null, 12], [LIVE, still, 2]]) db.prepare('INSERT INTO video VALUES (?, ?, ?, ?, 0, ?, ?, ?, 1)').run(p, '/cloud/2024-08', 'icloud-test', files[p].length, live, live ? '2024:08:05 10:00:00' : '2024:08:03 10:00:00', duration);

const dsm = require('../lib/dsm.js');
const shows = require('../lib/photo-shows.js');
const cache = require('../lib/film-cache.js');
const data = require('../lib/film-data.js');
const select = require('../lib/film-select.js');
const script = require('../lib/film-script.js');
const deliver = require('../lib/film-deliver.js');
const prepare = require('../lib/film-prepare.js');
const photos = require('../lib/photos.js');
const { topicFilter } = require('../lib/photo-topics.js');

const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
const downloads = [];
dsm.setTransport(async (p) => {
  if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
  downloads.push(JSON.parse(p.path)[0]); return { type: 'image/jpeg', body: Buffer.from([0xFF, 0xD8, 1]), truncated: false };
});
dsm.setOpener(opener(files));
const summers = () => shows.list().filter((s) => s.type === 'event' && s.kind === 'summer');

test('Ohne Themen-Tabelle bleibt alles wie bisher', () => {
  assert.equal(topicFilter()(site[0]), true);
  shows.reset();
  assert.ok(shows.list().some((s) => s.type === 'event' && /März/.test(s.when)), 'the site days still look like a trip');
});

test('Arbeit und Papier nie, unsicher nur mit Gesichtern', () => {
  db.exec('CREATE TABLE photo_topic (path TEXT PRIMARY KEY, topic TEXT, score REAL, set_by TEXT)');
  const faces = db.prepare('SELECT path FROM photo WHERE face_count > 0 LIMIT 1').get().path;
  const paper = db.prepare('SELECT path FROM photo WHERE face_count > 0 LIMIT 1 OFFSET 1').get().path;
  site.forEach((p, i) => topic(p, i % 2 ? 'work' : 'unsure'));
  topic(faces, 'unsure'); topic(paper, 'paper'); topic(CLIP, 'private');
  const allowed = topicFilter();
  assert.equal(allowed(site[1]), false); assert.equal(allowed(site[0]), false, 'unsure without faces'); assert.equal(allowed(faces), true);
  assert.equal(allowed(paper), false); assert.equal(allowed('/unknown'), true);
  topic('/v.mov', 'unsure');
  assert.equal(topicFilter()('/v.mov'), false); assert.equal(topicFilter()('/v.mov', 2), true, 'faces of a video still');
  shows.reset();
  assert.equal(shows.list().some((s) => /März/.test(s.when)), false, 'days with work pictures only are no trip');
  assert.equal(shows.everything().some((e) => e.photos.some((p) => p.path === paper)), false);
});

test('Auswahl: keine Serienbilder, keine Screenshots, Tage verteilt, mit Startwert wiederholbar', () => {
  const p = (i, day, extra = {}) => ({ path: `/x/${i}.jpg`, part: 0, day, taken: `${day.replace(/-/g, ':')} 10:${String(i % 60).padStart(2, '0')}:00`, pixels: 12e6, faces: [], lat: 1, width: 4, height: 3, phash: (BigInt(i + 1) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'), ...extra });
  const list = [...Array.from({ length: 30 }, (_, i) => p(i, `2024-08-0${1 + (i % 3)}`)), p(31, '2024-08-01', { phash: 'ffffffffffffffff', taken: '2024:08:01 12:00:00' }), p(32, '2024-08-01', { phash: 'fffffffffffffffe', taken: '2024:08:01 12:00:40' }),
    p(33, '2024-08-02', { path: '/x/Screenshot 1.jpg' }), p(34, '2024-08-02', { paper: 0.9 }), p(35, '2024-08-02', { taken: null, lat: null, width: 1170, height: 2532 })];
  const a = select.choose(list, 9, select.seeded(1));
  assert.deepEqual(a.map((x) => x.path), select.choose(list, 9, select.seeded(1)).map((x) => x.path));
  assert.equal(new Set(a.map((x) => x.day)).size, 3);
  assert.equal(a.some((x) => /Screenshot|\/3[45]\./.test(x.path)), false);
  assert.ok(a.filter((x) => /\/3[12]\./.test(x.path)).length <= 1, 'one of two burst shots');
  assert.deepEqual([...a].sort(select.byTime), a);
});

test('Drehbuch haelt den Vertrag: Titel, Kapitel, Paare, Collagen, Bewegung, Laenge, Takt', async () => {
  cache.put(CLIP, files[CLIP].length, { clip: Buffer.from('clip'), still: Buffer.from('jpg'), meta: { ms: 6200, sound: true, w: 1920, h: 1080, faces: 2, focus: [0.4, 0.4] } });
  cache.put(LIVE, files[LIVE].length, { clip: Buffer.from('live'), still: null, meta: { ms: 2000, sound: false, w: 1440, h: 1080, faces: 1, focus: [0.5, 0.5] } });
  shows.reset();
  const show = shows.find('seriessummer');
  const { photos: all, videos, parts } = data.load(show);
  const random = select.seeded(3);
  const clips = videos.map((v) => ({ ...v, meta: cache.get(v.path, v.size).meta, rank: random() }));
  assert.equal(clips.length, 2);
  const { film, sources } = script.build({ show: { ...show, parts }, photos: select.choose(all, 64, random), clips, music: { title: 'T', artist: 'A', bpm: 100, offset_ms: 100, duration_ms: 300000, src: 'film' } });
  assert.equal(film.kind, 'summer'); assert.equal(film.title, 'Sommerurlaube'); assert.equal(film.subtitle, '2023–2024');
  const types = film.scenes.map((s) => s.type);
  assert.equal(types[0], 'title'); assert.equal(types.at(-1), 'end');
  assert.deepEqual(film.scenes.filter((s) => s.type === 'chapter').map((s) => s.text), ['2023', '2024']);
  for (const t of ['pair', 'collage', 'clip']) assert.ok(types.includes(t) || (t === 'pair' && types.includes('trio')), t);
  assert.ok(film.seconds <= 240 && film.seconds > 100, String(film.seconds)); assert.ok(film.scenes.length <= 55);
  for (const s of film.scenes) { assert.ok(s.media.every((k) => film.media[k])); assert.ok(Number.isInteger(s.beats) && s.beats > 0 && s.beats % 2 === 0); }
  assert.ok(film.scenes.find((s) => s.caption).caption.includes('2023'));
  const video = film.media.find((m) => m.type === 'clip' && !m.live);
  assert.deepEqual({ ...video }, { type: 'clip', w: 1920, h: 1080, focus: [0.4, 0.4], faces: 2, ms: 6200, sound: true });
  assert.ok(film.media.some((m) => m.live));
  assert.ok(film.media.every((m) => m.w <= 1920 && m.h <= 1080 && m.focus.every((v) => v >= 0 && v <= 1)));
  assert.equal(sources.length, film.media.length);
  assert.equal(/cloud|IMG_/.test(JSON.stringify(film)), false, 'no path reaches the Beamer');
  const event = summers()[0];
  const one = shows.find(event.id);
  const single = script.build({ show: one, photos: select.choose(data.load(one).photos, 46, select.seeded(1)), clips: [] }).film;
  assert.match(single.subtitle, /^August 202[34], Meerort, Kroatien$/); assert.ok(single.seconds <= 180);
  assert.equal(single.music, null); assert.equal(single.scenes[0].beats, 6, 'without bpm beats are seconds');
});

test('Film: Ankuendigung, nur Verlangtes wird geladen, fehlende Clips, Abbruch, leer, Synology weg', async () => {
  const sent = []; const wanted = [{ k: 0 }, { k: null }, { k: 1 }, { done: true }];
  deliver.reset(async (method, route, extra = {}) => {
    if (route.startsWith('/screen-film/wish')) return { silent: false };
    sent.push({ method, route, ...extra });
    if (method === 'POST') return { id: 'f1' };
    return method === 'GET' ? wanted.shift() : {};
  });
  const made = await deliver.start(summers()[0].id, 7);
  assert.equal(made.film, 'f1'); assert.ok(made.scenes > 5);
  assert.equal(deliver.busy(), true);
  assert.deepEqual(await deliver.step('f1'), { delivered: true });
  assert.equal(sent.at(-1).route, '/screen-film/f1/0'); assert.equal(sent.at(-1).type, 'image/jpeg');
  assert.deepEqual(await deliver.step('f1'), { idle: true, active: true });
  assert.deepEqual(await deliver.step('other'), { done: true });
  fs.rmSync(cache.dir(), { recursive: true, force: true });
  await deliver.step('f1');
  assert.deepEqual(await deliver.step('f1'), { done: true });
  assert.deepEqual(await deliver.step('f1'), { done: true });
  await assert.rejects(deliver.start('sffffffffffff'), /nicht gefunden/);
  assert.equal(sent.at(-1).json.error, 'unreachable');
  dsm.setOpener(async () => { throw new Error('offline'); });
  assert.deepEqual(await deliver.start('seriessummer', 1), { error: 'unreachable' });
  dsm.setOpener(opener(files));
});

test('Vorbereitung: ein Video je Schritt in den Worker, Ergebnis im Speicher, Abbruch und Pause', async () => {
  const puts = []; let release = null; let dropped = 0;
  const worker = {
    put: async (job, at, size, body) => { let n = 0; if (Buffer.isBuffer(body)) n = body.length; else for await (const c of body) n += c.length; puts.push({ at, size, n }); },
    clip: async (job, opts, signal) => { if (release === false) await new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); }); return { video: Buffer.from('mp4').toString('base64'), still: Buffer.from('jpg').toString('base64'), ms: 6000, w: 1920, h: 1080, sound: false, faces: 1, focus: [0.5, 0.5] }; },
    drop: async () => { dropped++; },
  };
  prepare.setWorker(worker, ['clip']);
  assert.deepEqual(await prepare.prepare(), { rendered: true });
  assert.deepEqual(await prepare.prepare(), { rendered: true });
  assert.deepEqual(await prepare.prepare(), { done: true });
  assert.equal(puts.length, 2); assert.equal(puts[0].n, puts[0].size); assert.equal(dropped, 2);
  assert.equal(cache.stillOf(CLIP).toString(), 'jpg'); assert.equal(cache.stills().length, 2);
  assert.equal(fs.statSync(cache.get(CLIP).file).mode & 0o777, 0o600);
  fs.rmSync(cache.dir(), { recursive: true, force: true });
  release = false; prepare.setWorker(worker, ['clip']); // removed behind its back: the night looks again
  assert.deepEqual(await prepare.prepare(5), { working: true });
  prepare.abort();
  assert.deepEqual(await prepare.prepare(), { aborted: true });
  fs.writeFileSync(path.join(dir, 'nas-pause'), '');
  assert.deepEqual(await prepare.prepare(), { paused: true });
  fs.rmSync(path.join(dir, 'nas-pause'));
  prepare.setWorker({ ...worker, clip: async () => null }, ['clip']);
  assert.deepEqual(await prepare.prepare(), { failed: true });
  assert.ok(cache.failed(CLIP) || cache.failed(LIVE));
});

test('Zufallsalben lassen Arbeitsbilder weg, ein gewaehltes Album zeigt alles', async () => {
  const names = site.filter((p) => p.startsWith('/cloud/2024-03')).map((p) => p.split('/').pop());
  process.env.BH_FACES_SOURCES = 'icloud-test:year-month:/cloud';
  const got = [];
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (p.api === 'SYNO.FileStation.Download') return { type: 'image/jpeg', body: Buffer.from([0xFF, 0xD8, 1]), truncated: false };
    const dirs = { '/cloud': ['2024'], '/cloud/2024': ['2024-03'] }[p.folder_path];
    return json({ success: true, data: { files: dirs ? dirs.map((n) => ({ name: n, path: n === '2024-03' ? '/cloud/2024-03' : `${p.folder_path}/${n}`, isdir: true })) : names.map((n, i) => ({ name: n, path: `${p.folder_path}/${n}`, isdir: false, additional: { size: 200_000 + i * 20_000, time: { mtime: i * 100 } } })) } });
  });
  photos.reset(async (x) => { got.push(x); });
  assert.equal((await photos.pushNext('all')).done, true, 'only work pictures: nothing to show');
  const [a] = await photos.albums();
  assert.ok((await photos.pushNext(a.id)).caption);
  delete process.env.BH_FACES_SOURCES;
});
