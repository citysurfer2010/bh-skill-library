'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mov, opener, box, full, u32 } = require('./mp4-fixture.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp4-'));
process.env.HOME = dir;
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');

const dsm = require('../lib/dsm.js');
const { findMoov, parseMoov, spanFor } = require('../lib/mp4-meta.js');
const { send, PARTIAL_FROM } = require('../lib/film-source.js');
const { imageSize } = require('../lib/image-size.js');
dsm.setTransport(async () => ({ type: 'application/json', body: Buffer.from('{"success":true,"data":{"sid":"S"}}') }));

test('Videokopf: Laenge, Aufnahmezeit und Lage der Bilder aus wenigen Stuecken', async () => {
  const file = mov(40); const read = async (at, n) => file.subarray(at, at + n);
  const moov = await findMoov(read, file.length);
  const meta = parseMoov(moov.data);
  assert.equal(meta.duration, 40); assert.equal(meta.taken, '2024:08:02 11:30:00');
  assert.equal(meta.tracks[0].length, 40);
  const first = meta.tracks[0][0].at;
  assert.deepEqual(spanFor(meta.tracks, 10, 14), [first + 8000, first + 15000], 'starts at the key frame before');
  assert.equal(spanFor(meta.tracks, 100, 120), null);
  assert.equal(parseMoov(mov(3, { created: null }).subarray(-100)), null);
  assert.equal(await findMoov(async () => null, 100), null);
});

test('Grosse Datei: nur Kopf und Ausschnitt; ohne Bereichsabruf ganz, ueber 400 MB gar nicht', async () => {
  const data = mov(100, { sampleBytes: 1000 }); const log = []; const puts = [];
  const worker = { put: async (job, at, size, body) => { let n = 0; if (Buffer.isBuffer(body)) n = body.length; else for await (const c of body) n += c.length; puts.push([at, n]); } };
  dsm.setOpener(opener({ '/v.mov': data }, { log }));
  // The file claims to be big: the index size decides how it is loaded.
  const big = { path: '/v.mov', size: PARTIAL_FROM + 1 };
  const window = await send(big, 'j', worker);
  assert.deepEqual(window, { from: 35, to: 55 });
  assert.equal(puts.length, 3); assert.ok(puts[2][1] < data.length / 2, 'only a part of the pictures is loaded');
  puts.length = 0;
  dsm.setOpener(opener({ '/v.mov': data }, { ranges: false }));
  assert.deepEqual(await send(big, 'j', worker), {});
  assert.deepEqual(puts, [[0, data.length]]);
  assert.equal(await send({ path: '/v.mov', size: 500 * 1024 * 1024 }, 'j', worker), null);
  await assert.rejects(dsm.openFile('/weg.mov'), (e) => e.code === 408);
  assert.equal(await dsm.readRange('/v.mov', 10, 5), null);
});

test('Bildmasse aus dem Dateianfang, aufrecht gedreht', () => {
  const sof = Buffer.from([0xFF, 0xC0, 0, 17, 8, 0x0B, 0xB8, 0x0F, 0xA0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const exif = Buffer.alloc(30); exif.write('Exif\0\0II*\0', 'latin1'); exif.writeUInt32LE(8, 10); exif.writeUInt16LE(1, 14); exif.writeUInt16LE(0x0112, 16); exif.writeUInt16LE(6, 24);
  const app1 = Buffer.concat([Buffer.from([0xFF, 0xE1, 0, exif.length + 2]), exif]);
  assert.deepEqual(imageSize(Buffer.concat([Buffer.from([0xFF, 0xD8]), sof])), { width: 4000, height: 3000 });
  assert.deepEqual(imageSize(Buffer.concat([Buffer.from([0xFF, 0xD8]), app1, sof])), { width: 3000, height: 4000 });
  const heic = (angle) => Buffer.concat([box('ftyp', Buffer.from('heic')), full('ispe', u32(512, 512)), full('ispe', u32(4032, 3024)), box('irot', Buffer.from([angle]))]);
  assert.deepEqual(imageSize(heic(0)), { width: 4032, height: 3024 }); assert.deepEqual(imageSize(heic(3)), { width: 3024, height: 4032 });
  assert.equal(imageSize(Buffer.from('nothing here at all')), null); assert.equal(imageSize(Buffer.from([0xFF, 0xD8, 0xFF])), null);
});
