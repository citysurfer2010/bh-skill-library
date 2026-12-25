'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
process.env.HOME = dir; process.env.BH_FACES_DB = path.join(dir, 'f.db');
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
const dsm = require('../../../bh-nas/server/lib/dsm.js');
const store = require('../lib/store.js');
const indexer = require('../lib/indexer.js');
const { readGps } = require('../lib/exif-gps.js');

/** A minimal EXIF block with GPS data in either byte order. */
function exif({ little = true, lat = [46, 58, 12], latRef = 'N', lon = [11, 0, 36], lonRef = 'E', alt = 1930, gps = true } = {}) {
  const b = Buffer.alloc(200); const u16 = (v, o) => (little ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o)); const u32 = (v, o) => (little ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o));
  b.write(little ? 'II' : 'MM', 0, 'latin1'); u16(42, 2); u32(8, 4);
  const entry = (at, tag, type, count, value) => { u16(tag, at); u16(type, at + 2); u32(count, at + 4); if (typeof value === 'string') b.write(value, at + 8, 'latin1'); else u32(value, at + 8); };
  u16(1, 8); entry(10, gps ? 0x8825 : 0x0112, 4, 1, 30);
  u16(6, 30); entry(32, 1, 2, 2, latRef); entry(44, 2, 5, 3, 110); entry(56, 3, 2, 2, lonRef); entry(68, 4, 5, 3, 134); entry(80, 5, 1, 1, 0); entry(92, 6, 5, 1, 158);
  const ratios = (list, at) => list.forEach((v, i) => { u32(v, at + i * 8); u32(1, at + i * 8 + 4); });
  ratios(lat, 110); ratios(lon, 134); ratios([alt], 158);
  return Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1, 0, 0]), Buffer.from('Exif\0\0', 'latin1'), b]);
}

test('Ort aus dem Dateikopf: beide Byte-Reihenfolgen, Suedhalbkugel, ohne Ort, abgeschnitten', () => {
  for (const little of [true, false]) assert.deepEqual(readGps(exif({ little })).gps, { lat: 46.97, lon: 11.01, alt: 1930 });
  assert.deepEqual(readGps(exif({ latRef: 'S', lonRef: 'W' })).gps, { lat: -46.97, lon: -11.01, alt: 1930 });
  assert.deepEqual(readGps(exif({ gps: false })), { found: true, gps: null });
  assert.equal(readGps(exif({ lat: [0, 0, 0], lon: [0, 0, 0] })).gps, null, '0/0 is an empty value, not a place');
  assert.equal(readGps(exif().subarray(0, 60)).gps, null);
  assert.deepEqual(readGps(Buffer.from('kein Bild')), { found: false, gps: null });
});

test('Index: Orte kommen nach der Warteschlange, nur der Dateikopf wird geholt, jedes Bild einmal', async () => {
  const limits = []; const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
  dsm.setTransport(async (p, o) => {
    if (p.method === 'login') return json({ success: true, data: { sid: 'S' } });
    if (p.api === 'SYNO.FileStation.Download') { limits.push(o.limit); return p.path.includes('weg') && o.limit < 1e6 ? json({ success: false, error: { code: 408 } }) : { type: 'image/jpeg', body: p.path.includes('ohne') ? exif({ gps: false }) : exif(), truncated: false }; }
    const files = p.folder_path === '/Bilder' ? [{ name: '2024_02 Winter', isdir: true, additional: { time: { mtime: 1 } } }] : ['mit.jpg', 'ohne.jpg', 'weg.jpg'].map((name, i) => ({ name, isdir: false, additional: { size: 500_000 + i, time: { mtime: 5 } } }));
    return json({ success: true, data: { files: files.map((f) => ({ ...f, path: `${p.folder_path}/${f.name}` })) } });
  });
  indexer.setAnalyzer(async () => ({ faces: [], phash: '', pixels: 1 }));
  for (let i = 0; i < 4; i++) await indexer.step();
  assert.equal(store.counts().placesOpen, 3); limits.length = 0;
  assert.deepEqual(await indexer.step(), { places: 3, known: 1 });
  assert.deepEqual([...new Set(limits)], [64 * 1024]);
  assert.deepEqual({ ...store.open().prepare("SELECT lat, lon, alt, place_state FROM photo WHERE path LIKE '%mit.jpg'").get() }, { lat: 46.97, lon: 11.01, alt: 1930, place_state: 1 });
  assert.equal(store.open().prepare("SELECT place_state s FROM photo WHERE path LIKE '%weg.jpg'").get().s, 2);
  assert.deepEqual(await indexer.step(), { done: true });
  assert.equal(JSON.stringify(store.counts()).includes('46.97'), false, 'the status tool never shows a place');
});
