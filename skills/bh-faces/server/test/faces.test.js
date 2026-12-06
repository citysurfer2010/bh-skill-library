'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faces-'));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db');
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const dsm = require('../../../bh-nas/server/lib/dsm.js');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');

const KB = 1024; const JPEG = Buffer.from([0xFF, 0xD8, 1]);
const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
const img = (name, size) => ({ name, isdir: false, additional: { size, time: { mtime: 5 } } });
const fp = Buffer.alloc(128 * 4, 1).toString('base64');

function nas(tree, downloads = []) {
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (p.api === 'SYNO.FileStation.Download') { downloads.push(p.path); return { type: 'image/jpeg', body: JPEG, truncated: false }; }
    return json({ success: true, data: { files: (tree[p.folder_path] || []).map((f) => ({ ...f, path: `${p.folder_path}/${f.name}` })) } });
  });
}
const reset = () => { store.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(process.env.BH_FACES_DB + s, { force: true }); };

test('Index: nur Alben mit Jahreszahl, Kopien nur einmal, PNG zaehlt mit, Ende wird gemeldet', async () => {
  reset();
  const dl = [];
  nas({ '/Bilder': [{ name: '2006_07 Ä', isdir: true, additional: { time: { mtime: 9 } } }, { name: 'Kind1_Unsortiert', isdir: true, additional: { time: { mtime: 9 } } }],
    '/Bilder/2006_07 Ä': [img('a.jpg', 500 * KB), img('kopie.jpg', 500 * KB), img('b.jpg', 800 * KB), img('x.png', 800 * KB)] }, dl);
  indexer.setAnalyzer(async () => ({ faces: [{ box: [0, 0, 1, 1], score: 0.9, sharpness: 50, fingerprint: fp, crop: JPEG.toString('base64') }] }));
  assert.deepEqual(await indexer.step(), { scanned: '2006_07 Ä', added: 3, skipped: { live: 0, video: 0, other: 0 } });
  assert.deepEqual(await indexer.step(), { faces: 1 });
  assert.deepEqual(await indexer.step(), { faces: 1 });
  assert.deepEqual(await indexer.step(), { faces: 1 });
  assert.deepEqual(await indexer.step(), { done: true });
  const c = store.counts();
  assert.deepEqual(c.photos, { pending: 0, done: 3, duplicate: 1, error: 0 });
  assert.equal(c.faces, 3); assert.equal(c.albums, 1); assert.equal(dl.length, 3);
  assert.equal(c.sources.bilder.photos.done, 3);
});

test('Index: kaputtes Bild wird uebersprungen, ausgefallene Analyse bleibt offen', async () => {
  reset();
  nas({ '/Bilder': [{ name: '2010 A', isdir: true, additional: { time: { mtime: 1 } } }], '/Bilder/2010 A': [img('a.jpg', 500 * KB)] });
  await (indexer.setAnalyzer(async () => { throw new Error('weg'); }), indexer.step());
  await assert.rejects(indexer.step(), /weg/);
  assert.equal(store.counts().photos.pending, 1);
  indexer.setAnalyzer(async () => null);
  assert.deepEqual(await indexer.step(), { error: true });
  assert.equal(store.counts().photos.error, 1);
});

test('Werkzeuge geben nie Fingerabdruecke oder Gesichter zurueck', () => {
  assert.deepEqual([...require('../tools/index.js').TOOL_NAMES].sort(), ['index_step', 'status']);
});

test('Index: dasselbe Bild zweimal ergibt keine doppelten Gesichter', async () => {
  reset();
  nas({ '/Bilder': [{ name: '2010 A', isdir: true, additional: { time: { mtime: 1 } } }], '/Bilder/2010 A': [img('a.jpg', 500 * KB)] });
  indexer.setAnalyzer(async () => ({ faces: [] }));
  await indexer.step();
  const face = { box: [0, 0, 1, 1], score: 0.9, sharpness: 50, fingerprint: fp, crop: null };
  store.saveFaces('/Bilder/2010 A/a.jpg', [face, face]);
  store.saveFaces('/Bilder/2010 A/a.jpg', [face, face]);
  assert.equal(store.counts().faces, 2);
});

test('Index: Synology offline laesst Bilder offen, Fehler zur Datei zaehlen', async () => {
  reset();
  nas({ '/Bilder': [{ name: '2011 A', isdir: true, additional: { time: { mtime: 1 } } }], '/Bilder/2011 A': [img('a.jpg', 500 * KB)] });
  await indexer.step();
  dsm.setTransport(async (p) => { if (p.method === 'login') return json({ success: true, data: { sid: 'S' } }); throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' }); });
  await assert.rejects(indexer.step(), /offline/);
  assert.equal(store.counts().photos.pending, 1);
  dsm.setTransport(async (p) => (p.method === 'login' ? json({ success: true, data: { sid: 'S' } }) : json({ success: false, error: { code: 408 } })));
  assert.deepEqual(await indexer.step(), { error: true });
  assert.equal(store.counts().photos.error, 1);
});

// 06.12.2026: the iCloud library (mostly HEIC, PNG, live photos) joins the index as its own source.
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(16)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(16)]);
const ICLOUD = 'bilder:albums:/Bilder, icloud-test:year-month:/photo/Mediathek';
const dir2 = (name, mtime = 7) => ({ name, isdir: true, additional: { time: { mtime } } });

function nasFiles(tree, bodies, downloads = []) {
  dsm.setTransport(async (p) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (p.api === 'SYNO.FileStation.Download') { const f = JSON.parse(p.path)[0]; downloads.push(f); return { type: 'application/octet-stream', body: bodies[f] || JPEG, truncated: false }; }
    if (!(p.folder_path in tree)) return json({ success: false, error: { code: 408 } });
    return json({ success: true, data: { files: tree[p.folder_path].map((f) => ({ ...f, path: `${p.folder_path}/${f.name}` })) } });
  });
}

test('iCloud: Jahr/Jahr-Monat, HEIC und PNG kommen dran, Livefotos und Videos werden nur gezaehlt', async () => {
  reset(); process.env.BH_FACES_SOURCES = ICLOUD;
  try {
    const M = '/photo/Mediathek/2026/2026-11'; const types = [];
    nasFiles({ '/Bilder': [], '/photo/Mediathek': [dir2('2026'), dir2('Fremd')], '/photo/Mediathek/2026': [dir2('2026-11'), dir2('2025-01')],
      [M]: [img('IMG_1.HEIC', 2000 * KB), img('IMG_1_HEVC.MOV', 3000 * KB), img('IMG_2.PNG', 900 * KB), img('IMG_3.MOV', 9000 * KB), img('IMG_4.JPG', 20 * KB), img('IMG_5.AAE', 1 * KB)] },
    { [`${M}/IMG_1.HEIC`]: HEIC, [`${M}/IMG_2.PNG`]: PNG });
    indexer.setAnalyzer(async (body, type) => { types.push(type); return { faces: [] }; });
    assert.deepEqual(await indexer.step(), { scanned: '2026-11', added: 2, skipped: { live: 1, video: 1, other: 2 } });
    assert.deepEqual(await indexer.step(), { faces: 0 });
    assert.deepEqual(await indexer.step(), { faces: 0 });
    assert.deepEqual(await indexer.step(), { done: true });
    assert.deepEqual(types.sort(), ['image/heic', 'image/png']);
    const c = store.counts();
    assert.equal(c.albums, 1, 'Monat mit falschem Jahr und Ordner ohne Jahr bleiben draussen');
    assert.deepEqual(c.sources['icloud-test'].photos, { pending: 0, done: 2, duplicate: 0, error: 0 });
    assert.deepEqual(c.skipped, { live: 1, video: 1, other: 2 });
    const kinds = store.open().prepare("SELECT kind, source FROM photo ORDER BY kind").all().map((r) => `${r.source}:${r.kind}`);
    assert.deepEqual(kinds, ['icloud-test:heif', 'icloud-test:png']);
  } finally { delete process.env.BH_FACES_SOURCES; }
});

test('iCloud: Kopie auf dem Server wird gelesen statt die Synology zu fragen', async () => {
  reset();
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
  fs.mkdirSync(path.join(local, '2026/2026-12'), { recursive: true });
  fs.writeFileSync(path.join(local, '2026/2026-12/IMG_9.HEIC'), Buffer.concat([HEIC, Buffer.alloc(200 * KB - HEIC.length)]));
  process.env.BH_FACES_SOURCES = `icloud-test:year-month:/photo/Mediathek:${local}`;
  try {
    const dl = [];
    nasFiles({ '/photo/Mediathek': [dir2('2026')], '/photo/Mediathek/2026': [dir2('2026-12')], '/photo/Mediathek/2026/2026-12': [img('IMG_9.HEIC', 200 * KB), img('IMG_8.HEIC', 300 * KB)] },
      { '/photo/Mediathek/2026/2026-12/IMG_8.HEIC': HEIC }, dl);
    indexer.setAnalyzer(async () => ({ faces: [] }));
    await indexer.step();
    const results = [await indexer.step(), await indexer.step()];
    assert.deepEqual(results.sort((a, b) => Number(!!a.local) - Number(!!b.local)), [{ faces: 0 }, { faces: 0, local: true }]);
    assert.deepEqual(dl, ['/photo/Mediathek/2026/2026-12/IMG_8.HEIC']);
  } finally { delete process.env.BH_FACES_SOURCES; fs.rmSync(local, { recursive: true, force: true }); }
});

test('Quellen: fehlender Ordner haelt die anderen nicht auf, kaputte Angabe wird abgelehnt', async () => {
  reset(); process.env.BH_FACES_SOURCES = ICLOUD;
  try {
    nasFiles({ '/Bilder': [dir2('2012 A')], '/Bilder/2012 A': [img('a.jpg', 500 * KB)] });
    assert.equal((await indexer.step()).scanned, '2012 A');
    process.env.BH_FACES_SOURCES = 'X:albums:rel';
    reset();
    await assert.rejects(indexer.step(), /BH_FACES_SOURCES/);
  } finally { delete process.env.BH_FACES_SOURCES; }
});

test('Datenbank aus Version 1: HEIC-Fehler kommen erneut dran, Alben werden neu gelesen, alles ist Quelle bilder', async () => {
  reset();
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(process.env.BH_FACES_DB);
  old.exec(`CREATE TABLE album (path TEXT PRIMARY KEY, name TEXT NOT NULL, sort TEXT NOT NULL, mtime INTEGER, scanned_mtime INTEGER);
    CREATE TABLE photo (path TEXT PRIMARY KEY, album TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER, status TEXT NOT NULL DEFAULT 'pending', face_count INTEGER);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO album VALUES ('/Bilder/2010 A', '2010 A', '201000', 5, 5);
    INSERT INTO photo VALUES ('/Bilder/2010 A/a.jpg', '/Bilder/2010 A', 1, 5, 'error', NULL), ('/Bilder/2010 A/b.jpg', '/Bilder/2010 A', 2, 5, 'done', 0);
    INSERT INTO meta VALUES ('albumsAt', '${Date.now()}');`);
  old.close();
  const c = store.counts();
  assert.deepEqual(c.photos, { pending: 1, done: 1, duplicate: 0, error: 0 });
  assert.equal(c.albumsOpen, 1);
  assert.equal(c.sources.bilder.photos.pending, 1);
  assert.equal(store.getMeta('albumsAt'), null);
  store.markPhoto('/Bilder/2010 A/a.jpg', 'error');
  store.close();
  assert.equal(store.counts().photos.error, 1, 'die Umstellung laeuft nur einmal');
});

test('Analyse: absturzverdaechtiges Bild wird nach drei Versuchen aufgegeben, ein ruhender Dienst nicht', async () => {
  reset();
  nas({ '/Bilder': [dir2('2013 A')], '/Bilder/2013 A': [img('a.jpg', 500 * KB)] });
  await indexer.step();
  indexer.setAnalyzer(async () => { throw new indexer.AnalyzerError('Gesichtsanalyse nicht erreichbar', false); });
  for (let i = 0; i < 4; i++) await assert.rejects(indexer.step(), /nicht erreichbar/);
  assert.equal(store.counts().photos.pending, 1);
  indexer.setAnalyzer(async () => { throw new indexer.AnalyzerError('Gesichtsanalyse antwortet mit 500', true); });
  await assert.rejects(indexer.step(), /500/);
  await assert.rejects(indexer.step(), /500/);
  assert.deepEqual(await indexer.step(), { error: true });
  assert.equal(store.counts().photos.error, 1);
});

test('Formate werden am Inhalt erkannt, nicht am Namen', () => {
  const { sniff, kindOfName } = require('../lib/sources.js');
  assert.equal(sniff(Buffer.concat([JPEG, Buffer.alloc(12)])), 'jpeg');
  assert.equal(sniff(PNG), 'png');
  assert.equal(sniff(HEIC), 'heif');
  assert.equal(sniff(Buffer.from('nicht wirklich ein Bild')), null);
  assert.equal(kindOfName('x.HEIF'), 'heif'); assert.equal(kindOfName('x.mov'), null);
});
