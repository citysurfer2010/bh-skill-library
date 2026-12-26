'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shows-'));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'shows' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
fs.writeFileSync(path.join(dir, 'places.tsv'), 'Musterdorf\t46.97\t11.01\tAT\nMusterstadt\t52.5\t13.4\tDE\nMeerort\t43.5\t16.4\tHR\n');
const HOME = [52.52, 13.41, 40]; const SNOW = [46.97, 11.01, 1900]; const SEA = [43.51, 16.44, 5];

const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT, sort TEXT, source TEXT);
CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT, size INTEGER, status TEXT, kind TEXT, taken TEXT, pixels INTEGER, face_count INTEGER, lat REAL, lon REAL, alt REAL, twin_of TEXT);`);
let no = 0;
function album(name, source, sort) { db.prepare('INSERT OR IGNORE INTO album VALUES (?, ?, ?, ?)').run(`/${source}/${name}`, name, sort, source); return `/${source}/${name}`; }
function photo(a, day, [lat, lon, alt] = [null, null, null], faces = 1, extra = {}) {
  no++; const x = { size: 500_000 + no, status: 'done', kind: 'heif', ...extra };
  db.prepare('INSERT INTO photo VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)').run(`${a}/IMG_${String(no).padStart(5, '0')}`, a, x.size, x.status, x.kind, day && `${day.replace(/-/g, ':')} 10:${String(no % 60).padStart(2, '0')}:00`, 4e6, faces, lat, lon, alt);
}
const phone = (day, spot, n, faces) => { const m = album(day.slice(0, 7), 'icloud-test', day.slice(0, 7).replace('-', '')); for (let i = 0; i < n; i++) photo(m, day, spot, faces === undefined ? i % 3 : faces); };
for (const year of [2023, 2024]) {
  for (let d = 1; d <= 28; d++) phone(`${year}-05-${String(d).padStart(2, '0')}`, HOME, 1);
  for (const d of ['10', '11', '13', '14']) phone(`${year}-02-${d}`, SNOW, 10);
  phone(`${year}-02-12`, undefined, 3); phone(`${year}-02-15`, HOME, 1); phone(`${year}-02-16`, SNOW, 5);
  for (const d of ['01', '02', '03', '04', '05']) phone(`${year}-08-${d}`, SEA, 8);
  phone(`${year}-12-24`, HOME, 10);
}
for (const y of ['2022', '2023', '2024']) { const a = album(`${y}-11_Familienshooting`, 'bilder', `${y}11`); for (let i = 0; i < 30; i++) photo(a, null, undefined, 4); }
photo(album('2024-11_Familienshooting', 'bilder', '202411'), null, undefined, 4, { status: 'duplicate' });
photo(album('2004-01 Skifahren', 'bilder', '200401'), null, undefined, 2, { kind: 'jpeg' });
album('2010-05 Lernen', 'bilder', '201005');
db.close();

const dsm = require('../lib/dsm.js');
const shows = require('../lib/photo-shows.js');
const { TOOLS, TOOL_NAMES } = require('../tools/index.js');
const run = async (name, args) => { const r = await TOOLS[name].handler(args || {}); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };

test('Ereignisse: Shootings, Ski, Sommer und Weihnachten werden erkannt, Ort und Musik passen', async () => {
  const list = await run('list');
  const series = Object.fromEntries(list.filter((s) => s.type === 'series').map((s) => [s.kind, s]));
  assert.deepEqual(Object.keys(series).sort(), ['christmas', 'shooting', 'ski', 'summer']);
  assert.equal(series.shooting.label, 'Familienshootings'); assert.equal(series.shooting.when, '2022–2024'); assert.equal(series.shooting.photos, 36);
  assert.equal(series.ski.when, '2004–2024'); assert.equal(series.ski.music.id, 'apresski'); assert.equal(series.shooting.music.id, 'piano');
  const ski = list.find((s) => s.type === 'event' && s.kind === 'ski' && s.year === '2024');
  assert.equal(ski.label, 'Skiurlaub 2024'); assert.equal(ski.when, 'Musterdorf, Österreich · Februar');
  assert.equal(ski.photos, 43, 'the day without a place inside the trip belongs to it, the day after coming home does not');
  assert.match(list.find((s) => s.type === 'event' && s.kind === 'summer').when, /Meerort, Kroatien · August/);
  assert.equal(list.some((s) => /Lernen/.test(s.label)), false);
  assert.equal((await run('list', { search: 'ski 2024 musterdorf' })).length, 1);
});

test('Ergebnis enthaelt weder Pfade noch Koordinaten', async () => {
  const text = JSON.stringify([await run('list'), await run('sources')]);
  assert.equal(/IMG_|icloud-test|\/bilder\/|46\.97/.test(text), false);
  assert.deepEqual([...TOOL_NAMES].sort(), ['list', 'person_film', 'remove', 'save', 'sources']);
});

test('Abspielen: nach Aufnahmezeit, je Jahr begrenzt, Menschen zuerst, auf Reisen auch der Ort', () => {
  const q = shows.play('seriesshooting');
  assert.equal(q.length, 36); assert.equal(q[0].caption, 'Familienshooting 2022 · November'); assert.match(q[35].caption, /2024/);
  assert.equal(new Set(q.map((x) => x.path)).size, 36);
  const { choose } = require('../lib/photo-events.js');
  const pics = Array.from({ length: 90 }, (_, i) => ({ path: `p${String(i).padStart(2, '0')}`, taken: '', faces: i % 3, pixels: 1 }));
  assert.equal(choose({ kind: 'shooting', photos: pics }, 9).every((p) => p.faces === 2), true);
  assert.equal(choose({ kind: 'summer', photos: pics }, 9).filter((p) => !p.faces).length, 3);
  assert.equal(shows.play('s000000000000'), null);
});

test('Eigene Schau: anlegen, abspielen, loeschen; gefundene nur ausblenden', async () => {
  const { parts, music } = await run('sources', { kind: 'summer' });
  assert.equal(parts.length, 2); assert.ok(music.some((m) => m.id === 'piano'));
  const made = await run('save', { title: 'Am Meer', parts: parts.map((p) => p.id), per_part: 5, music: 'piano' });
  assert.match(made.id, /^own[0-9a-f]{12}$/); assert.equal(made.photos, 10); assert.equal(made.when, '2023–2024');
  assert.equal((await run('list'))[0].label, 'Am Meer'); assert.equal(shows.play(made.id).length, 10);
  assert.equal(fs.statSync(path.join(dir, 'photo-shows.json')).mode & 0o777, 0o600);
  const changed = await run('save', { show: made.id, title: 'Kroatien', parts: [parts[0].id], per_part: 3 });
  assert.equal(changed.id, made.id); assert.equal(changed.photos, 3); assert.deepEqual(changed.parts, [parts[0].id]); assert.equal(changed.music.id, 'relax');
  assert.match((await run('save', { show: 'own000000000000', title: 'x', parts: [parts[0].id] })).error, /gibt es nicht/);
  const file = path.join(dir, 'photo-shows.json'); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(parts[0].id, 's111111111111'));
  assert.equal(shows.play(made.id).length, 3, 'an event that got a new id is still found by its time');
  assert.match((await run('save', { title: 'x', parts: ['a000000000000'] })).error, /gibt es nicht/);
  assert.match((await run('save', { title: ' ', parts: [parts[0].id] })).error, /Name/);
  assert.match((await run('save', { title: 'x', parts: [parts[0].id], music: 'polka' })).error, /Musik/);
  assert.equal((await run('remove', { show: made.id })).hidden, false);
  assert.equal((await run('remove', { show: 'seriesski' })).hidden, true);
  assert.equal((await run('list')).some((s) => s.id === 'seriesski' || s.id === made.id), false);
  await run('remove', { show: 'seriesski', undo: true });
  assert.equal((await run('list')).some((s) => s.id === 'seriesski'), true);
  assert.match((await run('remove', { show: 'quatsch' })).error, /gibt es nicht/);
});

test('Slideshow spielt eine Schau bis zum Ende', async () => {
  const photos = require('../lib/photos.js'); const got = [];
  dsm.setTransport(async (p) => (p.method === 'login' ? { type: 'application/json', body: Buffer.from('{"success":true,"data":{"sid":"S"}}') } : { type: 'image/jpeg', body: Buffer.from([0xFF, 0xD8, 1]), truncated: false }));
  photos.reset(async (p) => { got.push(p); });
  await photos.pushNext('seriesshooting');
  for (let i = 0; i < 36; i++) await photos.pushNext('next');
  assert.equal(got.length, 37); assert.equal(got[36].done, true);
  await assert.rejects(photos.pushNext('sffffffffffff'), /Bilderschau nicht gefunden/);
});

test('Ohne Index gibt es einfach keine Schauen', () => {
  process.env.BH_FACES_DB = path.join(dir, 'fehlt.db'); shows.reset();
  assert.deepEqual(shows.list(), []);
  delete process.env.BH_FACES_DB; shows.reset();
});

test('Alte Alben: Reiseziel im Namen genuegt, Laufnummer faellt weg, Besuch von dort ist keine Reise', () => {
  const { folderKind, detect } = require('../lib/photo-events.js');
  assert.deepEqual(['1999-04 Kanada', '1999-08 Nordsee', '1998-06 Sverige_1', '1997-07 Portugal', '1996-01_Freunde aus Portugal', '1999-07 Besuch in Musterstadt', '1998 Romantik', '1997-05 Reisender'].map(folderKind), ['travel', 'summer', 'summer', 'summer', null, null, null, null]);
  const { parseAlbum } = require('../lib/photo-pick.js');
  const albums = ['2001-09 Kanada', '2001-09 Kanada (kurz)', '2002-01 Skifahren', '2002-01 Skiurlaub', '2003-06_001_Muster-Trip', '2003-10 Malta'].map((n) => ({ ...parseAlbum(n), path: n }));
  const photos = albums.flatMap((a, k) => Array.from({ length: k === 5 ? 5 : 25 }, (_, i) => ({ path: `${a.path}/${i}`, album: a.path })));
  const found = detect({ photos, albums });
  assert.deepEqual(found.map((e) => [e.label, e.when, e.photos.length]), [['Kanada', 'September 2001', 50], ['Skiurlaub 2002', 'Januar', 50], ['Muster-Trip', 'Juni 2003', 25]]);
});

test('Regeln: Wochenende im Sommer ist kein Urlaub, Skiwoche auch mit wenigen Pistenfotos, Ort mit den meisten Fotos', () => {
  const { detect, trips } = require('../lib/photo-events.js');
  const HOME_AT = { lat: 10, lon: 10 }; const all = [];
  const add = (day, spot, n, alt = 100) => { for (let i = 0; i < n; i++) all.push({ path: `${day}/${spot.lat}/${alt}/${i}`, album: 'a', day, taken: `${day} 10:00:${String(i % 60).padStart(2, '0')}`, ...spot, alt }); };
  for (let m = 1; m <= 12; m++) for (let d = 14; d <= 16; d++) add(`2024-${String(m).padStart(2, '0')}-${d}`, HOME_AT, 1);
  const LAKE = { lat: 12, lon: 10 }; const VALLEY = { lat: 8, lon: 10 }; const CITY = { lat: 10, lon: 13 }; const FAR = { lat: 10, lon: 16 };
  for (const d of ['05', '06', '07']) add(`2024-07-${d}`, LAKE, 10); // weekend
  for (const d of ['01', '02', '03', '04', '05']) add(`2024-08-${d}`, LAKE, 10); // five days
  for (const d of ['05', '06', '07', '08', '09']) add(`2024-02-${d}`, VALLEY, 10, 400);
  add('2024-02-06', VALLEY, 2, 1200); add('2024-02-08', VALLEY, 1, 1200); // three pictures from the slope
  for (const d of ['20', '21', '22', '23', '24']) add(`2024-03-${d}`, VALLEY, 10, 400);
  add('2024-03-21', VALLEY, 5, 1200); // only one day up there
  add('2024-05-06', FAR, 5); add('2024-05-07', FAR, 5); add('2024-05-08', CITY, 40); // most days in one, most pictures in the other
  assert.deepEqual(trips(all).map((t) => [t.kind, t.from]), [['ski', '2024-02-05'], ['travel', '2024-03-20'], ['travel', '2024-05-06'], ['travel', '2024-07-05'], ['summer', '2024-08-01']]);
  const may = trips(all).find((t) => t.from === '2024-05-06');
  assert.equal(may.tour, true); assert.equal(may.spot.lon, CITY.lon);
  assert.equal(detect({ photos: all, albums: [] }).length, 5);
  // a long day on the way (one spot) against a holiday spread over many spots of one region; the ski holiday is named after the mountain
  for (let i = 0; i < 6; i++) add(`2024-09-0${i + 1}`, { lat: 13.6 + i / 10, lon: 10 }, 8);
  add('2024-09-07', { lat: 11.5, lon: 10 }, 20);
  assert.ok(trips(all).find((t) => t.from === '2024-09-01').spot.lat > 13);
  const TOWN = { lat: 11, lon: 10 }; const SLOPE = { lat: 11.4, lon: 10 };
  for (const d of ['01', '02', '03', '04', '05']) add(`2024-12-${d}`, TOWN, 10);
  add('2024-12-02', SLOPE, 2, 1200); add('2024-12-04', SLOPE, 2, 1200);
  assert.equal(trips(all).find((t) => t.kind === 'ski' && t.from === '2024-12-01').spot.lat, SLOPE.lat);
});

test('Ortsname einer Rundreise: im Ausland das Land, im Inland der Ort', () => {
  const before = process.env.BH_PLACES_FILE; const file = path.join(dir, 'orte.tsv');
  fs.writeFileSync(file, 'Musterstadt\t50\t10\tDE\nMeerort\t45\t15\tHR\nVorort\t52\t10\tDE\t2000\nGrossstadt\t52.04\t10\tDE\t400000\n'); process.env.BH_PLACES_FILE = file;
  try {
    const name = require('../lib/photo-places.js').open(); const { km } = require('../lib/photo-events.js');
    assert.equal(name({ lat: 50, lon: 10 }, true, km), 'Musterstadt'); assert.equal(name({ lat: 45, lon: 15 }, true, km), 'Kroatien'); assert.equal(name({ lat: 45, lon: 15 }, false, km), 'Meerort, Kroatien'); assert.equal(name({ lat: 52, lon: 10 }, false, km), 'Grossstadt');
  } finally { if (before === undefined) delete process.env.BH_PLACES_FILE; else process.env.BH_PLACES_FILE = before; }
});
