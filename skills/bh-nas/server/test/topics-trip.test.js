'use strict';
/** Unsure pictures without faces: part of a recognised trip they stay, at home and in random or year shows they do not. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir });
const HOME = [52.52, 13.41]; const SEA = [43.51, 16.44]; const PLAIN = [null, null];

const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT, source TEXT);
CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT, size INTEGER, status TEXT, kind TEXT, taken TEXT, pixels INTEGER, face_count INTEGER, lat REAL, lon REAL, alt REAL, twin_of TEXT);
CREATE TABLE video (path TEXT PRIMARY KEY, album TEXT, source TEXT, size INTEGER, taken TEXT, duration REAL, live_of TEXT);
CREATE TABLE face (photo TEXT, box TEXT, score REAL, sharpness REAL, fingerprint BLOB);
CREATE TABLE photo_topic (path TEXT PRIMARY KEY, topic TEXT, score REAL, set_by TEXT);`);
let no = 0;
function photo(album, day, [lat, lon], faces, topic, source = 'icloud-test') {
  no++;
  db.prepare('INSERT OR IGNORE INTO album VALUES (?, ?, ?)').run(`/m/${album}`, album, source);
  const p = `/m/${album}/IMG_${no}.JPG`;
  db.prepare('INSERT INTO photo VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, NULL)').run(p, `/m/${album}`, 500_000 + no, 'done', 'jpeg', `${day.replace(/-/g, ':')} 10:${String(no % 60).padStart(2, '0')}:00`, 12e6, faces, lat, lon);
  if (topic) db.prepare('INSERT INTO photo_topic VALUES (?, ?, 1, ?)').run(p, topic, 'auto');
  return p;
}
for (let d = 1; d <= 28; d++) photo('2024-05', `2024-05-${String(d).padStart(2, '0')}`, HOME, 1);
for (let d = 1; d <= 6; d++) for (let i = 0; i < 6; i++) photo('2024-08', `2024-08-0${d}`, SEA, 1);
const view = photo('2024-08', '2024-08-03', SEA, 0, 'unsure');
const unplaced = photo('2024-08', '2024-08-04', PLAIN, 0, 'unsure');
const atHome = photo('2024-08', '2024-08-04', HOME, 0, 'unsure');
const site = photo('2024-08', '2024-08-02', SEA, 0, 'work');
const receipt = photo('2024-08', '2024-08-02', SEA, 0, 'paper');
const later = photo('2024-09', '2024-09-20', SEA, 0, 'unsure');
// A trip known only from its dated folder.
for (let i = 0; i < 24; i++) photo('2019_07 Urlaub Meerort', '2019-07-05', PLAIN, 1, null, 'bilder');
const old = photo('2019_07 Urlaub Meerort', '2019-07-06', PLAIN, 0, 'unsure', 'bilder');

const shows = require('../lib/photo-shows.js');
const film = require('../lib/film-data.js');
const { topicFilter } = require('../lib/photo-topics.js');

const event = (year) => shows.everything().find((e) => e.year === year && e.kind === 'summer');

test('Die Reise wird ohne die unsicheren Bilder erkannt und bekommt sie danach zurueck', () => {
  const trip = event('2024');
  const paths = trip.photos.map((p) => p.path);
  assert.deepEqual([trip.from, trip.to], ['2024-08-01', '2024-08-06']);
  assert.ok(paths.includes(view) && paths.includes(unplaced));
  for (const p of [atHome, site, receipt, later]) assert.equal(paths.includes(p), false);
  assert.ok(event('2019').photos.some((p) => p.path === old), 'trip from a dated folder');
});

test('Schau und Film zeigen sie, Zufalls- und Jahresschauen nicht', () => {
  const trip = event('2024');
  const queue = shows.play(trip.id);
  const allowed = topicFilter();
  assert.ok(queue.filter((e) => allowed(e.path, undefined, e.trip)).some((e) => e.path === view));
  assert.ok(film.load(shows.find(trip.id)).photos.some((p) => p.path === view));
  assert.equal(allowed(view), false, 'the random and year stream asks without trip');
});

test('Videos einer Reise ebenso; was inzwischen Arbeit ist, faellt heraus', () => {
  db.prepare('INSERT INTO video VALUES (?, ?, ?, 1000, ?, 5, NULL)').run('/m/2024-08/V.MOV', '/m/2024-08', 'icloud-test', '2024:08:03 11:00:00');
  db.prepare("INSERT INTO photo_topic VALUES ('/m/2024-08/V.MOV', 'unsure', 1, 'auto')").run();
  const trip = event('2024');
  assert.equal(film.load(shows.find(trip.id)).videos.length, 1);
  db.prepare("UPDATE photo_topic SET topic = 'work' WHERE path = ?").run(view);
  assert.equal(film.load(shows.find(trip.id)).photos.some((p) => p.path === view), false);
});

test('Kopien erben das Thema des behaltenen Bildes, mit twin_of und bei gleicher Groesse', () => {
  const add = db.prepare("INSERT INTO photo(path, album, size, status, kind, twin_of) VALUES (?, '/m/x', ?, ?, 'jpeg', ?)");
  const topic = db.prepare("INSERT INTO photo_topic VALUES (?, ?, 1, 'auto')");
  add.run('/k/work.jpg', 901, 'done', null); topic.run('/k/work.jpg', 'work');
  add.run('/k/own.jpg', 902, 'done', null); topic.run('/k/own.jpg', 'private');
  add.run('/c/twin.jpg', 11, 'duplicate', '/k/work.jpg');
  add.run('/c/same.jpg', 901, 'duplicate', null);
  add.run('/c/chain.jpg', 11, 'duplicate', null);
  add.run('/c/freed.jpg', 902, 'duplicate', null); topic.run('/c/freed.jpg', 'work');
  const allowed = topicFilter();
  for (const p of ['/c/twin.jpg', '/c/same.jpg', '/c/chain.jpg']) assert.equal(allowed(p), false, p);
  assert.equal(allowed('/c/freed.jpg'), true, 'the kept picture is private');
});
