'use strict';
/** A picked album: named by a person it shows all; a month album of a phone leaves work and paperwork out. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'album-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { HOME: dir, BH_FACES_DB: path.join(dir, 'faces.db'), BH_FACES_SOURCES: 'bilder:albums:/Bilder,icloud-test:year-month:/m' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const month = (m) => `/m/2024/2024-${m}`;
const db = new DatabaseSync(process.env.BH_FACES_DB);
db.exec(`CREATE TABLE photo (path TEXT PRIMARY KEY, size INTEGER, status TEXT, kind TEXT, twin_of TEXT, face_count INTEGER, taken TEXT);
CREATE TABLE photo_topic (path TEXT PRIMARY KEY, topic TEXT, score REAL, set_by TEXT);`);
const tree = {
  '/Bilder': ['2024_07 Fest'], '/m': ['2024'], '/m/2024': ['2024-05', '2024-06'],
  '/Bilder/2024_07 Fest': ['a.jpg'], [month('05')]: ['work.jpg', 'paper.jpg', 'unsure.jpg', 'family.jpg'], [month('06')]: ['site.jpg'],
};
for (const [file, topic] of [['/Bilder/2024_07 Fest/a.jpg', 'work'], [`${month('05')}/work.jpg`, 'work'], [`${month('05')}/paper.jpg`, 'paper'], [`${month('05')}/unsure.jpg`, 'unsure'], [`${month('06')}/site.jpg`, 'work']]) {
  db.prepare("INSERT INTO photo_topic VALUES (?, ?, 1, 'auto')").run(file, topic);
}
db.close();

const dsm = require('../lib/dsm.js');
const photos = require('../lib/photos.js');
let size = 1000;
const sizes = new Map();
const entry = (folder, name) => {
  const p = `${folder}/${name}`; if (!sizes.has(p)) sizes.set(p, ++size * 700);
  return { name, path: p, isdir: !name.endsWith('.jpg'), additional: { size: sizes.get(p), time: { mtime: sizes.get(p) } } };
};
const shown = [];
dsm.setTransport(async (p) => {
  const json = (o) => ({ type: 'application/json', truncated: false, body: Buffer.from(JSON.stringify(o)) });
  if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
  if (p.api === 'SYNO.FileStation.Download') { shown.push(JSON.parse(p.path)[0].split('/').pop()); return { type: 'image/jpeg', truncated: false, body: Buffer.from([0xFF, 0xD8, 1]) }; }
  return json({ success: true, data: { files: (tree[p.folder_path] || []).map((n) => entry(p.folder_path, n)) } });
});

async function play(name) {
  photos.reset(async () => {});
  const album = (await photos.albums()).find((a) => a.path.endsWith(name));
  shown.length = 0;
  let next = album.id;
  for (let i = 0; i < 10 && !(await photos.pushNext(next)).done; i++) next = 'next';
  return [...shown].sort();
}

test('Monatsalbum ohne Arbeit und Belege; benanntes Album zeigt alles; nie leer', async () => {
  assert.deepEqual(await play('2024-05'), ['family.jpg', 'unsure.jpg']);
  assert.deepEqual(await play('2024_07 Fest'), ['a.jpg']);
  assert.deepEqual(await play('2024-06'), ['site.jpg'], 'nothing would be left');
});

test('Regression: „Nicht zeigen“ gilt auch im gewählten Album und wenn sonst nichts übrig bliebe', async () => {
  const d = new DatabaseSync(process.env.BH_FACES_DB);
  d.exec(`CREATE TABLE person (id INTEGER PRIMARY KEY, hidden INTEGER); CREATE TABLE face (id INTEGER PRIMARY KEY, photo TEXT); CREATE TABLE face_person (face INTEGER, person INTEGER);
    INSERT INTO person VALUES (1, 1)`);
  for (const [i, p] of ['/Bilder/2024_07 Fest/a.jpg', `${month('05')}/family.jpg`, `${month('06')}/site.jpg`].entries()) {
    d.prepare("INSERT INTO photo(path, size, status, kind) VALUES (?, ?, 'done', 'jpeg')").run(p, i + 1);
    d.prepare('INSERT INTO face VALUES (?, ?)').run(i + 1, p);
    d.prepare('INSERT INTO face_person VALUES (?, 1)').run(i + 1);
  }
  d.close();
  assert.deepEqual(await play('2024_07 Fest'), []);
  assert.deepEqual(await play('2024-05'), ['unsure.jpg']);
  assert.deepEqual(await play('2024-06'), []);
});
