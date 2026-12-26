'use strict';
/** Person films and hidden persons, on a made-up faces.db. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'person-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'shows' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const db = new DatabaseSync(path.join(dir, 'faces.db'));
db.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT, sort TEXT, source TEXT);
CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT, size INTEGER, status TEXT, kind TEXT, taken TEXT, pixels INTEGER, face_count INTEGER, lat REAL, lon REAL, alt REAL, twin_of TEXT);
CREATE TABLE video (path TEXT PRIMARY KEY, album TEXT, size INTEGER, taken TEXT, live_of TEXT);
CREATE TABLE face (id INTEGER PRIMARY KEY, photo TEXT, box TEXT, sharpness REAL);
CREATE TABLE person (id INTEGER PRIMARY KEY, name TEXT, birth_year INTEGER, hidden INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE face_person (face INTEGER PRIMARY KEY, person INTEGER, set_by TEXT, score REAL);`);
db.exec("INSERT INTO person(id, name) VALUES (1, 'Ada'), (2, 'Ben'), (3, 'Cora')");
let no = 0;
function photo(day, people, faces = people.length) {
  no++;
  const album = `/b/${day.slice(0, 7)}`; const p = `${album}/IMG_${no}.jpg`;
  db.prepare('INSERT OR IGNORE INTO album VALUES (?, ?, ?, ?)').run(album, day.slice(0, 7), day.slice(0, 7).replace('-', ''), 'bilder');
  db.prepare("INSERT INTO photo VALUES (?, ?, ?, 'done', 'jpeg', ?, 4000000, ?, NULL, NULL, NULL, NULL)").run(p, album, 500_000 + no, `${day.replace(/-/g, ':')} 12:00:00`, faces);
  for (const who of people) {
    const id = Number(db.prepare("INSERT INTO face(photo, box, sharpness) VALUES (?, '[0.1,0.2,0.2,0.3]', 90)").run(p).lastInsertRowid);
    db.prepare("INSERT INTO face_person VALUES (?, ?, 'person', 1)").run(id, who);
  }
  return p;
}
for (const year of [2020, 2021, 2022]) for (let m = 1; m <= 6; m++) photo(`${year}-0${m}-10`, [1]);
const together = photo('2021-08-01', [1, 2]);
const hiddenShot = photo('2022-09-01', [1, 3]);
db.prepare("INSERT INTO video VALUES ('/b/2022-09/near.mov', '/b/2022-09', 9, '2022:09:01 12:01:00', NULL), ('/b/2022-09/far.mov', '/b/2022-09', 9, '2022:09:01 15:00:00', NULL)").run();
db.close();
const edit = (sql) => { const d = new DatabaseSync(path.join(dir, 'faces.db')); d.exec(sql); d.close(); };

const persons = require('../lib/photo-people.js');
const shows = require('../lib/photo-shows.js');
const { TOOLS } = require('../tools/index.js');
const run = async (name, args) => { const r = await TOOLS[name].handler(args || {}); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };

test('Personenfilm: ein Teil je Jahr, alle oder mindestens eine, Titel aus den Fotos', async () => {
  // Names reach a language model: the tool never lists or suggests any, and takes no numbers.
  for (const args of [{}, { people: ['Dora'] }, { people: ['1'] }]) {
    const { error } = await run('person_film', args);
    assert.match(error, /beamer\/people/); assert.doesNotMatch(error, /Ada|Ben|Cora/);
  }
  assert.deepEqual(await run('person_film', { people: ['ada'], preview: true }), { photos: 20, title: 'Ada, 2020 bis 2022' });
  assert.equal((await run('person_film', { people: ['Ada', 'Ben'], mode: 'all', preview: true })).title, 'Ada und Ben, 2021');
  assert.equal((await run('person_film', { people: ['Ada'], from: '2021-01-01', to: '2021-12-31', preview: true })).photos, 7);
  assert.equal(persons.window({ last: 2 }, new Date('2026-12-26T00:00:00Z')).from, '2024-12-26');
  assert.match((await run('person_film', { people: ['Ada'], from: '2022-01-01', to: '2021-01-01' })).error, /Ende/);
  assert.match((await run('person_film', { people: ['Ada'], mode: 'x' })).error, /mode/);
  assert.match((await run('person_film', { people: ['Ben'], from: '2030-01-01' })).error, /keine Fotos/);
});

test('Start ohne Speichern ist ein Entwurf, Speichern bleibt und erneuert sich', async () => {
  const draft = await run('person_film', { people: ['Ada'] });
  const again = await run('person_film', { people: ['Ben'] });
  assert.equal((await run('list')).filter((s) => s.draft).length, 1);
  assert.notEqual(draft.show, again.show);
  const saved = await run('person_film', { people: ['Ada'], save: true, title: 'Unsere Ada' });
  const listed = (await run('list')).find((s) => s.id === saved.show);
  assert.equal(listed.label, 'Unsere Ada'); assert.equal(listed.photos, 20); assert.ok(listed.people); assert.equal(listed.parts, undefined);
  assert.equal(shows.play(saved.show).length, 20);
  assert.equal(shows.play(saved.show).some((x) => x.path === together), true);
  assert.equal(JSON.stringify(await run('list')).includes('IMG_'), false);
});

test('Nicht zeigen: Fotos mit der Person und Videos direkt daneben fallen überall weg', async () => {
  edit('UPDATE person SET hidden = 1 WHERE id = 3');
  const hidden = persons.hiddenPhotos();
  assert.equal(hidden.has(hiddenShot), true);
  assert.equal(hidden.has('/b/2022-09/near.mov'), true);
  assert.equal(hidden.has('/b/2022-09/far.mov'), false);
  assert.match((await run('person_film', { people: ['Cora'] })).error, /finde ich nicht/);
  assert.equal((await run('person_film', { people: ['Ada'], preview: true })).photos, 19);
  const saved = (await run('list')).find((s) => s.label === 'Unsere Ada');
  assert.equal(shows.play(saved.id).some((x) => x.path === hiddenShot), false);
  edit('UPDATE person SET hidden = 1 WHERE id = 1');
  assert.equal((await run('list')).some((s) => s.label === 'Unsere Ada'), false, 'no film without its person');
});

test('Grosses Jahr: höchstens 80, ein Drittel mit anderen zusammen, scharfe zuerst', () => {
  const list = Array.from({ length: 300 }, (_, i) => ({ path: `/x/${i}`, album: '/x', day: `2019-${String(1 + (i % 12)).padStart(2, '0')}-01`, faces: i % 4 === 0 ? 3 : 1 }));
  edit("UPDATE person SET hidden = 0; DELETE FROM face; DELETE FROM face_person");
  const d = new DatabaseSync(path.join(dir, 'faces.db'));
  list.forEach((p, i) => {
    d.prepare("INSERT INTO face(id, photo, box, sharpness) VALUES (?, ?, '[0.1,0.1,0.2,0.2]', ?)").run(i + 1, p.path, i);
    d.prepare("INSERT INTO face_person VALUES (?, 1, 'auto', 1)").run(i + 1);
  });
  d.close();
  const [part] = persons.partsFor({ ids: [1], mode: 'any' }, list, []);
  assert.equal(part.photos.length, 80); assert.equal(part.total, 300);
  assert.equal(part.photos.filter((p) => p.faces === 3).length >= 27, true);
  assert.equal(new Set(part.photos.map((p) => p.day.slice(5, 7))).size, 12);
});

test('Regression: „Nicht zeigen“ hat keine Lücke bei gewählten Alben, neuer Analyse und größerer Kopie', async () => {
  edit('UPDATE person SET hidden = 0');
  edit(`CREATE TABLE face_lost (id INTEGER PRIMARY KEY, photo TEXT, person INTEGER);
    CREATE TABLE person_photo (photo TEXT, person INTEGER); CREATE TABLE person_merged (old INTEGER PRIMARY KEY, new INTEGER); CREATE TABLE person_gone (id INTEGER PRIMARY KEY);
    INSERT INTO photo(path, album, size, status, kind) VALUES ('/x/old', '/x', 1, 'duplicate', 'jpeg'), ('/x/big', '/x', 2, 'done', 'jpeg'), ('/x/gone', '/x', 3, 'done', 'jpeg');
    UPDATE photo SET twin_of = '/x/big' WHERE path = '/x/old';
    INSERT INTO face_lost(photo, person) VALUES ('/x/old', 2); INSERT INTO person_photo VALUES ('/x/gone', 2);
    UPDATE person SET hidden = 1 WHERE id = 2`);
  const hidden = persons.hiddenPhotos();
  for (const p of ['/x/old', '/x/big', '/x/gone']) assert.equal(hidden.has(p), true, p);
});

test('Regression: gespeicherte Filme folgen beim Zusammenlegen und verlieren gelöschte Personen samt Titel', async () => {
  edit('UPDATE person SET hidden = 0');
  const file = path.join(dir, 'photo-shows.json');
  fs.writeFileSync(file, JSON.stringify({ shows: [
    { id: 'own111111111111', title: '', people: { ids: [2], mode: 'any', from: '', to: '' }, music: 'relax' },
    { id: 'own222222222222', title: 'Cora und Ada', people: { ids: [1, 3], mode: 'any', from: '', to: '' }, music: 'relax' }], hidden: [] }));
  edit("INSERT INTO person_merged VALUES (2, 1); DELETE FROM person WHERE id = 2");
  shows.reset();
  assert.ok((await run('list')).some((s) => s.id === 'own111111111111'), 'the film of the merged person is still there');
  edit('INSERT INTO person_gone VALUES (3); DELETE FROM person WHERE id = 3');
  await run('list');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).shows.find((s) => s.id === 'own222222222222');
  assert.deepEqual([saved.people.ids, saved.title], [[1], '']);
});
