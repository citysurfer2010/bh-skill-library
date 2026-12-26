'use strict';
/** Regressions from the review of 26.12.2026: siblings, undo, hidden persons, deletion, one person once per picture. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-r-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db'); process.env.BH_FAMILY_DIR = dir;
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const store = require('../lib/store.js');
const { db, restore } = require('../lib/people-db.js');
const run = require('../lib/people-run.js');
const review = require('../lib/people-review.js');
const { choose } = require('../lib/people-choose.js');
const { expire, DELETED_MS } = require('../lib/people-undo.js');
const apple = require('../lib/people-apple.js');

const base = (n) => Array.from({ length: 128 }, (_, i) => (i === n ? 1 : 0));
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
/** Two children alike by 0.4, as siblings are: a shared part and an own one. */
const sibling = (own) => unit(base(0).map((x, i) => x * Math.sqrt(0.4) + base(own)[i] * Math.sqrt(0.6)));
const ONE = sibling(1); const TWO = sibling(2);
let noise = 0;
const look = (who, weight = 0.55) => unit(who.map((x, i) => x + base(10 + (noise++ % 100))[i] * weight));
const face = (vec, x = 0.1, extra = {}) => ({ box: [x, 0.2, 0.1, 0.15], score: 0.95, sharpness: 80, fingerprint: Buffer.from(new Float32Array(vec).buffer).toString('base64'), crop: Buffer.from('c').toString('base64'), ...extra });
let no = 0;
function photo(day, faces, name) {
  store.upsertAlbum({ path: '/b/2020 A', name: '2020 A', sort: '202001', mtime: 1, source: 'bilder' });
  const p = `/b/2020 A/${name || `p${++no}.jpg`}`;
  store.addPhoto({ path: '/b/2020 A', source: 'bilder' }, { path: p, additional: { size: 500_000 + p.length + no * 1000 } }, 'jpeg');
  store.saveResult(p, { taken: `${day.replace(/-/g, ':')} 10:00:00`, faces });
  return p;
}
const fresh = () => { store.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(process.env.BH_FACES_DB + s, { force: true }); db(); };
const all = async () => { while (await run.peopleStep()); };
const on = (p) => db().prepare('SELECT f.id, fp.person, fp.set_by setBy FROM face f LEFT JOIN face_person fp ON fp.face = f.id WHERE f.photo = ? ORDER BY f.id').all(p);
const groupOf = (p) => db().prepare('SELECT grp FROM face_state WHERE face = ?').get(on(p)[0].id).grp;
const count = (sql, ...args) => db().prepare(sql).get(...args).n;

test('Geschwister um 0,4: was beim ersten Kind falsch landete, wird beim Benennen des zweiten berichtigt', async () => {
  fresh();
  const first = []; const second = [];
  for (let i = 1; i <= 6; i++) first.push(photo(`2020-03-0${i}`, [face(look(ONE, 0.3))]));
  // Faces of the second child that look like the first one.
  await all();
  const one = (await choose({ action: 'name', name: 'Kind Eins', birth_year: 2015, group: groupOf(first[0]) }, 1e6)).person;
  // Faces of the second child that look more like the first one than they should: assigned without asking.
  const between = unit(TWO.map((x, i) => x + ONE[i] * 0.5));
  for (let i = 1; i <= 6; i++) second.push(photo(`2020-04-0${i}`, [face(look(between, 0.3))]));
  await all();
  assert.equal(second.filter((p) => on(p)[0].person === one).length, 6, 'the mistake this is about');
  const own = [1, 2, 3].map((i) => photo(`2020-05-0${i}`, [face(look(TWO, 0.3))]));
  await all();
  const rest = own.map((p) => on(p)[0].id);
  await choose({ action: 'name', name: 'Kind Zwei', birth_year: 2017, faces: rest }, 1e6);
  assert.equal(second.filter((p) => on(p)[0].person === one).length, 0);
  assert.equal(on(first[1])[0].person, one);
});

test('Ein Kind allein: im Mittelfeld wird gefragt', () => {
  const match = require('../lib/people-match.js');
  const v = (a) => new Float32Array(a);
  const person = (id, vec, birth) => ({ id, birth, examples: [1, 2, 3].map(() => ({ vec: v(vec), day: 18000 })) });
  const probe = { vec: v(unit(ONE.map((x, i) => x + base(9)[i] * 1.35))), day: 18000, good: true };
  const alone = match.bestPerson(probe, [person(1, ONE, 2015), person(2, base(50), 1980)], new Set());
  assert.equal(alone.lone, true); assert.equal(match.verdict(alone, probe), 'ask');
  const two = match.bestPerson(probe, [person(1, ONE, 2015), person(2, base(50), 2017)], new Set());
  assert.equal(two.lone, false); assert.equal(match.verdict(two, probe), 'auto');
});

test('Rückgängig nimmt auch mit, was die Nacht daraus gemacht hat', async () => {
  fresh();
  for (let i = 1; i <= 4; i++) photo(`2021-01-0${i}`, [face(look(ONE, 0.3))]);
  await all();
  const named = await choose({ action: 'name', name: 'Falsch', group: groupOf('/b/2020 A/p' + (no - 3) + '.jpg') }, 1e6);
  const later = [1, 2, 3, 4].map((i) => photo(`2021-02-0${i}`, [face(look(ONE, 0.3))]));
  await all();
  assert.equal(later.every((p) => on(p)[0].person === named.person), true);
  await choose({ action: 'undo', undo: named.undo }, 1e6);
  assert.equal(count('SELECT COUNT(*) n FROM face_person'), 0);
});

test('Eine Person steht nur einmal auf einem Foto', async () => {
  fresh();
  const start = [1, 2, 3, 4].map((i) => photo(`2022-01-0${i}`, [face(look(ONE, 0.3))]));
  await all();
  const id = (await choose({ action: 'name', name: 'Ada', group: groupOf(start[0]) }, 1e6)).person;
  const both = photo('2022-01-09', [face(look(ONE, 0.3)), face(look(TWO, 0.3), 0.6)]);
  await all();
  const [a, b] = on(both);
  assert.equal(a.person, id);
  await choose({ action: 'name', person: id, faces: [b.id] }, 1e6);
  assert.deepEqual(on(both).map((f) => f.person), [null, id]);
});

test('„Nicht zeigen“ bleibt beim Zusammenlegen und wenn das Gesicht bei neuer Analyse fehlt', async () => {
  fresh();
  const p = photo('2023-01-01', [face(look(ONE, 0.2))]); const other = photo('2023-01-02', [face(look(TWO, 0.2))]);
  await all();
  const a = (await choose({ action: 'name', name: 'Ada', faces: [on(p)[0].id] }, 1e6)).person;
  const b = (await choose({ action: 'name', name: 'Ben', faces: [on(other)[0].id] }, 1e6)).person;
  await choose({ action: 'hide', person: a, hidden: true });
  const merged = await choose({ action: 'merge', from: a, into: b }, 1e6);
  assert.equal(count('SELECT hidden n FROM person WHERE id = ?', b), 1);
  assert.equal(count('SELECT new n FROM person_merged WHERE old = ?', a), b);
  await choose({ action: 'undo', undo: merged.undo }, 1e6);
  assert.equal(count('SELECT hidden n FROM person WHERE id = ?', b), 0);
  assert.equal(count('SELECT COUNT(*) n FROM person_merged'), 0);
  store.saveFaces(p, []);
  restore();
  assert.equal(count('SELECT COUNT(*) n FROM person_photo WHERE photo = ? AND person = ?', p, a), 1);
});

test('Löschen entfernt den Namen: keine alten Rückgängig-Einträge, das eigene läuft ab', async () => {
  fresh();
  const shots = [1, 2, 3, 4].map((i) => photo(`2024-01-0${i}`, [face(look(ONE, 0.3))], `IMG_${i}.jpg`));
  await all();
  const named = await choose({ action: 'name', name: 'Zuname', group: groupOf(shots[0]) }, 1e6);
  await choose({ action: 'rename', person: named.person, name: 'Zuname Neu' });
  await assert.rejects(choose({ action: 'rename', person: named.person, name: '' }), /Namen/);
  const gone = await choose({ action: 'delete', person: named.person }, 1e6);
  const held = () => db().prepare('SELECT rows FROM person_undo').all().map((r) => r.rows).join('');
  await assert.rejects(choose({ action: 'undo', undo: named.undo }), /nicht mehr/);
  assert.equal((await review.overview()).persons.length, 0);
  assert.equal(db().prepare('SELECT COUNT(*) n FROM person_undo').get().n, 1);
  assert.equal(expire(Date.now() + DELETED_MS + 1000), 1);
  assert.equal(held(), '');
  await assert.rejects(choose({ action: 'undo', undo: gone.undo }), /nicht mehr/);
  assert.equal(count('SELECT id n FROM person_gone'), named.person);
  assert.equal(fs.readFileSync(process.env.BH_FACES_DB).includes('Zuname'), false, 'overwritten in the file as well');
});

test('Gelöschte Person kommt nicht über Apple Fotos zurück; Rückgängig stellt die Gruppe wieder her', async () => {
  fresh();
  const p = photo('2025-01-01', [face(look(ONE, 0.3))], 'IMG_9.jpg');
  const data = { version: 1, faces: [{ file: 'IMG_9.jpg', taken: '2025:01:01 10:00:00', group: 'uuid-7', name: 'Cora', x: 0.15, y: 0.27, w: 0.11 }] };
  await apple.apply(data, 'bilder');
  const id = db().prepare('SELECT id FROM person').get().id;
  const gone = await choose({ action: 'delete', person: id }, 1e6);
  await apple.apply(data, 'bilder');
  assert.equal(count('SELECT COUNT(*) n FROM person'), 0);
  await choose({ action: 'undo', undo: gone.undo }, 1e6);
  assert.equal(count('SELECT person n FROM apple_cluster'), id);
  assert.equal(on(p)[0].person, id);
});
