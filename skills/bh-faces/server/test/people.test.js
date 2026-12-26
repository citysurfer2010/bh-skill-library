'use strict';
/** People grouping with made-up fingerprints: groups by age, siblings, choices, undo, re-analysis, Apple groups. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db'); process.env.BH_FAMILY_DIR = dir;
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const store = require('../lib/store.js');
const { db, saveTorsos } = require('../lib/people-db.js');
const match = require('../lib/people-match.js');
const run = require('../lib/people-run.js');
const review = require('../lib/people-review.js');
const { choose } = require('../lib/people-choose.js');
const apple = require('../lib/people-apple.js');

// Identities are fixed directions; "noise" is another direction mixed in, so similarities are known.
const base = (n) => Array.from({ length: 128 }, (_, i) => (i === n ? 1 : 0));
const mix = (a, wa, b, wb) => { const v = a.map((x, i) => x * wa + b[i] * wb); const l = Math.hypot(...v); return v.map((x) => x / l); };
const ADA = base(0); const BEN = base(1); const GUEST = base(2);
let noise = 10;
const look = (who, weight = 0.6) => mix(who, 1, base(noise++ % 100 + 10), weight);
const b64 = (v) => Buffer.from(new Float32Array(v).buffer).toString('base64');
const face = (vec, x = 0.1, extra = {}) => ({ box: [x, 0.2, 0.1, 0.15], score: 0.95, sharpness: 80, fingerprint: b64(vec), crop: Buffer.from('crop').toString('base64'), ...extra });
let no = 0;
function photo(day, faces, { album = '/b/2020 A', source = 'bilder', name } = {}) {
  store.upsertAlbum({ path: album, name: '2020 A', sort: '202001', mtime: 1, source });
  const p = `${album}/${name || `p${++no}.jpg`}`;
  store.addPhoto({ path: album, source }, { path: p, additional: { size: 400_000 + p.length + Math.floor(Math.random() * 1e6) } }, 'jpeg');
  store.saveResult(p, { taken: `${day.replace(/-/g, ':')} 10:00:00`, faces });
  return p;
}
const fresh = () => { store.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(process.env.BH_FACES_DB + s, { force: true }); db(); };
const all = async () => { while (await run.peopleStep()); };
const assigned = () => db().prepare('SELECT fp.face, fp.set_by setBy, pe.name FROM face_person fp JOIN person pe ON pe.id = fp.person ORDER BY fp.face').all();
const facesOn = (p) => db().prepare('SELECT id FROM face WHERE photo = ? ORDER BY id').all(p).map((r) => r.id);

test('Regeln: Zeitfenster, Vorsprung, noch nicht geboren, Kleidung nur am selben Tag', () => {
  const v = (a) => new Float32Array(a);
  const person = (id, vec, day, birth) => ({ id, birth, examples: [1, 2, 3].map(() => ({ vec: v(vec), day })) });
  const probe = { vec: v(ADA), day: 18000, good: true };
  assert.equal(match.bestPerson(probe, [person(1, ADA, 18100)], new Set()).near, true);
  const far = match.bestPerson(probe, [person(1, ADA, 10000)], new Set());
  assert.equal(match.verdict(far, probe), 'ask', 'only examples from long ago: never without asking');
  assert.equal(match.verdict(match.bestPerson(probe, [person(1, ADA, 18000), person(2, mix(ADA, 1, BEN, 0.4), 18000)], new Set()), probe), 'ask', 'too close to a second person');
  assert.equal(match.bestPerson(probe, [person(1, ADA, 18000, 2030)], new Set()), null);
  assert.equal(match.bestPerson(probe, [person(1, ADA, 18000)], new Set([1])), null);
  const other = person(2, GUEST, 18000); // a second person, so that the first is not alone
  const unsure = { vec: v(mix(ADA, 0.45, BEN, 0.9)), day: 18000, good: true, lat: 50, lon: 10, torso: match.unitBytes(Buffer.from([200, 10, 10])) };
  const best = match.bestPerson(unsure, [person(1, ADA, 18000), other], new Set());
  const dressed = (torso, lat = 50) => new Map([[1, [{ vec: v(ADA), lat, lon: 10, torso: match.unitBytes(Buffer.from(torso)) }]]]);
  assert.equal(match.verdict(best, unsure), 'ask');
  assert.equal(match.verdict(best, unsure, dressed([200, 10, 10])), 'auto');
  assert.equal(match.verdict(best, unsure, dressed([10, 10, 200])), 'ask');
  assert.equal(match.verdict(best, unsure, dressed([200, 10, 10], 51)), 'ask', 'another place');
  const twins = new Map([...dressed([200, 10, 10]), [2, dressed([200, 10, 10]).get(1)]]);
  assert.equal(match.verdict(best, unsure, twins), 'ask', 'dressed alike says nothing');
});

test('Gruppieren, einmal benennen, neue Fotos kommen von selbst; Gäste bleiben ohne Namen', async () => {
  fresh();
  for (let i = 0; i < 6; i++) photo(`2020-03-0${i + 1}`, [face(look(ADA)), face(look(BEN), 0.5)]);
  photo('2020-04-01', [face(look(GUEST))]);
  photo('2020-04-02', [face(look(ADA), 0.1, { sharpness: 3 })]); // weak: never starts a group
  await all();
  let data = await review.overview();
  assert.equal(data.unnamed.length, 2, 'the guest is too small a group to be shown');
  assert.deepEqual(data.unnamed.map((g) => g.count), [6, 6]);
  const first = db().prepare('SELECT grp FROM face_state WHERE face = ?').get(facesOn('/b/2020 A/p1.jpg')[0]).grp;
  const out = await choose({ action: 'name', name: 'Ada', group: first }, 1e6);
  assert.equal(assigned().filter((r) => r.name === 'Ada').length, 7, 'the weak one follows');
  photo('2020-05-01', [face(look(ADA))]); await all();
  assert.equal(assigned().filter((r) => r.name === 'Ada').length, 8);
  data = await review.overview();
  assert.equal(data.persons[0].photos, 8);
  assert.equal(data.persons[0].from, '2020-03');
  assert.equal(data.unnamed.length, 1);
  await choose({ action: 'undo', undo: out.undo }, 1e6);
  assert.equal(assigned().length, 0, 'the person was new: undo takes it away with everything added since');
});

test('Ja, Nein, Entfernen, Zusammenlegen, Umbenennen, Verbergen, Löschen, alles zurücknehmbar', async () => {
  fresh();
  for (let i = 0; i < 5; i++) photo(`2021-01-0${i + 1}`, [face(look(ADA, 0.4))]);
  for (let i = 0; i < 4; i++) photo(`2021-02-0${i + 1}`, [face(look(BEN, 0.4))]);
  await all();
  const groups = () => review.overview().then((d) => d.unnamed.map((g) => g.group));
  const [a, b] = await groups();
  const ada = (await choose({ action: 'name', name: ' Ada ', birth_year: 2010, group: a }, 1e6)).person;
  assert.equal((await choose({ action: 'name', name: 'ada', faces: [facesOn('/b/2020 A/p' + no + '.jpg')[0]] }, 1e6)).person, ada, 'same name, same person');
  const ben = (await choose({ action: 'name', name: 'Ben', group: b }, 1e6)).person;
  // A face between the two is asked about, not assigned.
  const p = photo('2021-03-01', [face(mix(ADA, 0.75, BEN, 0.66))]); await all();
  const [mid] = facesOn(p);
  let data = await review.overview();
  assert.equal(data.questions.length, 1);
  const asked = data.questions[0].person;
  const card = data.questions[0].items[0];
  const which = card.group !== undefined ? { group: card.group } : { faces: card.ids };
  const no_ = await choose({ action: 'no', person: asked, ...which }, 1e6);
  assert.ok(!(await review.overview()).questions.some((q) => q.person === asked));
  await choose({ action: 'undo', undo: no_.undo }, 1e6);
  assert.equal((await review.overview()).questions.length, 1);
  await choose({ action: 'name', person: ben, faces: [mid] }, 1e6);
  await run.peopleStep();
  assert.equal(db().prepare('SELECT set_by FROM face_person WHERE face = ?').get(mid).set_by, 'person');
  await choose({ action: 'remove', person: ben, faces: [mid] });
  await require('../lib/people-judge.js').rejudge();
  assert.equal(db().prepare('SELECT person FROM face_person WHERE face = ?').get(mid)?.person === ben, false, 'a removed face never returns by itself');
  await assert.rejects(choose({ action: 'remove', person: ben, faces: [mid] }), /gehören nicht/);
  const merged = await choose({ action: 'merge', from: ben, into: ada }, 1e6);
  assert.equal((await review.overview()).persons.length, 1);
  await choose({ action: 'undo', undo: merged.undo }, 1e6);
  assert.equal((await review.overview()).persons.length, 2);
  await choose({ action: 'rename', person: ben, name: 'Benno' });
  await choose({ action: 'hide', person: ben, hidden: true });
  assert.deepEqual((await review.overview()).persons.find((x) => x.id === ben).hidden, true);
  const before = assigned().length;
  const gone = await choose({ action: 'delete', person: ben });
  assert.equal(db().prepare('SELECT COUNT(*) n FROM face_person WHERE person = ?').get(ben).n, 0);
  await choose({ action: 'undo', undo: gone.undo }, 1e6);
  assert.equal(assigned().length, before);
  await assert.rejects(choose({ action: 'undo', undo: gone.undo }), /nicht mehr/);
  await assert.rejects(choose({ action: 'name', name: '  ', faces: [mid] }), /Namen/);
  await assert.rejects(choose({ action: 'x' }), /Aktion/);
  assert.equal(review.facesOfPerson({ person: ada }).total, assigned().filter((r) => r.name === 'Ada').length);
  assert.ok(review.crop({ id: mid }).jpeg);
});

test('Überspringen kommt erst wieder, wenn die Gruppe deutlich wächst', async () => {
  fresh();
  for (let i = 0; i < 4; i++) photo(`2022-01-0${i + 1}`, [face(look(ADA, 0.4))]);
  await all();
  const [card] = (await review.overview()).unnamed;
  await choose({ action: 'skip', group: card.group });
  assert.equal((await review.overview()).unnamed.length, 0);
  for (let i = 0; i < 3; i++) photo(`2022-02-0${i + 1}`, [face(look(ADA, 0.4))]);
  await all();
  assert.equal((await review.overview()).unnamed.length, 1);
});

test('Neu berechnete Gesichter und Kopien behalten ihre Zuordnung', async () => {
  fresh();
  const vec = look(ADA, 0.2);
  const p = photo('2023-01-01', [face(vec)]);
  await all();
  await choose({ action: 'name', name: 'Ada', faces: facesOn(p) }, 1e6);
  store.saveResult(p, { taken: '2023:01:01 10:00:00', faces: [face(look(GUEST), 0.6), face(mix(vec, 1, base(120), 0.1), 0.11)] });
  await run.peopleStep();
  const rows = assigned();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].setBy, 'person');
  assert.equal(JSON.parse(db().prepare('SELECT box FROM face WHERE id = ?').get(rows[0].face).box)[0], 0.11);
  // A larger copy takes over: the faces move to it.
  store.addPhoto({ path: '/b/2020 A', source: 'bilder' }, { path: '/b/2020 A/big.jpg', additional: { size: 9e6 } }, 'jpeg');
  db().prepare("UPDATE photo SET phash = '00ff00ff00ff00ff', pb0 = 255, pixels = 1 WHERE path = ?").run(p);
  store.saveResult('/b/2020 A/big.jpg', { phash: '00ff00ff00ff00ff', pixels: 100, taken: '2023:01:01 10:00:00', faces: [face(vec, 0.11)] });
  await run.peopleStep();
  assert.deepEqual(assigned().map((r) => [r.face, r.name]), [[facesOn('/b/2020 A/big.jpg')[0], 'Ada']]);
});

test('Apple Fotos: unbenannte Gruppen kommen fertig an, ein Name genügt, die Wahl der Person gewinnt', async () => {
  fresh();
  const lib = { album: '/c/2024/2024-05', source: 'icloud-t' };
  const names = [1, 2, 3, 4].map((i) => photo(`2024-05-0${i}`, [face(look(i < 4 ? ADA : BEN, 0.4)), face(look(GUEST), 0.6)], { ...lib, name: `IMG_000${i}.HEIC` }));
  const entry = (i, over = {}) => ({ file: `IMG_000${i}.HEIC`, taken: `2024:05:0${i} 10:00:01`, group: 'uuid-1', name: '', x: 0.15, y: 0.27, w: 0.11, ...over });
  const data = { version: 1, faces: [entry(1), entry(2), entry(3), entry(1, { group: 'uuid-9', x: 0.9 }), entry(2, { file: 'IMG_9999.HEIC' })] };
  assert.deepEqual(await apple.apply(data, 'icloud-t'), { appleFaces: 3, appleTotal: 5 });
  await assert.rejects(apple.apply({}, 'icloud-t'), /Format/);
  await all();
  const card = (await review.overview()).unnamed.find((g) => db().prepare('SELECT apple FROM face_group WHERE grp = ?').get(g.group).apple);
  assert.equal(card.count, 3);
  await choose({ action: 'name', name: 'Ada', group: card.group }, 1e6);
  assert.deepEqual(assigned().filter((r) => r.setBy === 'apple').length, 3);
  // Later exports follow the name; a face the admin moved stays where it was put.
  const [four] = facesOn(names[3]);
  await choose({ action: 'name', name: 'Ben', faces: [four] }, 1e6);
  await apple.apply({ version: 1, faces: [...data.faces, entry(4)] }, 'icloud-t');
  assert.equal(db().prepare('SELECT set_by FROM face_person WHERE face = ?').get(four).set_by, 'person');
  assert.equal(assigned().find((r) => r.face === four).name, 'Ben');
  await apple.apply({ version: 1, faces: [entry(1, { group: 'uuid-2', name: 'Cora', x: 0.65 })] }, 'icloud-t');
  assert.ok((await review.overview()).persons.some((x) => x.name === 'Cora'), 'a name given in Photos is taken over');
  assert.equal(apple.stem('/a/IMG_E1234-123456.JPG'), 'img_1234');
});

test('Nachtlauf: Personen kommen zwischendurch und wenn der Index fertig ist; Oberkörper wird gemerkt', async () => {
  fresh();
  const p = photo('2025-01-01', [face(look(ADA))]);
  assert.deepEqual(await run.step(async () => ({ done: true })), { people: 1 });
  assert.equal((await run.step(async () => ({ faces: 1 }))).faces, 1);
  saveTorsos(p, [{ ...face(ADA), torso: Buffer.from([1, 2, 3]).toString('base64') }]);
  assert.equal(db().prepare('SELECT COUNT(*) n FROM face_torso').get().n, 1);
  store.saveFaces(p, []);
  assert.equal(db().prepare('SELECT COUNT(*) n FROM face_torso').get().n, 0);
});
