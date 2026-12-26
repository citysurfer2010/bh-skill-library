'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-store-'));
process.env.BH_FAMILY_DIR = dir;
const cache = require('../lib/film-cache.js');
const music = require('../lib/film-music.js');

test('Zwischenspeicher: was am laengsten ungenutzt ist, fliegt zuerst', () => {
  fs.rmSync(cache.dir(), { recursive: true, force: true });
  const meta = { ms: 1 };
  cache.put('/a.mov', 1, { clip: Buffer.alloc(400), meta });
  cache.put('/b.mov', 1, { clip: Buffer.alloc(400), meta });
  const old = new Date(Date.now() - 60_000);
  for (const e of ['mp4', 'json']) fs.utimesSync(path.join(cache.dir(), `${cache.keyOf('/b.mov')}.${e}`), old, old);
  process.env.BH_FILM_CACHE_BYTES = '1000';
  cache.put('/c.mov', 1, { clip: Buffer.alloc(400), meta });
  delete process.env.BH_FILM_CACHE_BYTES;
  assert.equal(cache.get('/b.mov'), null); assert.ok(cache.get('/a.mov', 1)); assert.ok(cache.get('/c.mov'));
  assert.equal(cache.get('/a.mov', 2), null, 'a changed file is prepared again');
});

test('Musik: passendes Stueck, nie zweimal hintereinander, ohne Datei das Webradio', () => {
  const show = { type: 'series', kind: 'ski', music: 'apresski' };
  assert.equal(music.pick(show, 150, Math.random).music.label, 'Après-Ski');
  fs.mkdirSync(path.join(dir, 'music'));
  for (const m of music.LIST.filter((x) => x.kind === 'ski')) fs.writeFileSync(path.join(dir, 'music', m.file), 'x');
  let last = '';
  for (let i = 0; i < 6; i++) { const { music: got, file } = music.pick(show, 150, Math.random); assert.equal(got.src, 'film'); assert.ok(got.bpm > 0 && got.duration_ms >= 150000); assert.notEqual(file, last); last = file; }
  assert.deepEqual(music.pick({ type: 'own', music: 'none' }, 150, Math.random), { music: null, file: null });
  for (const m of music.LIST) { assert.equal(m.license, 'CC BY 4.0'); assert.match(m.sha256, /^[0-9a-f]{64}$/); assert.ok(m.duration_ms >= 150000 && m.artist && m.title); }
  for (const kind of ['ski', 'summer', 'christmas', 'shooting', 'travel']) { const n = music.LIST.filter((m) => m.kind === kind).length; assert.ok(n >= 3 && n <= 4, kind); }
});
