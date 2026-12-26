'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const gateway = require('../lib/gateway');
const film = require('../lib/film-stream');
const prep = require('../lib/film-prep');
const indexer = require('../lib/face-indexer');

const calls = [];
function answers(map) {
  calls.length = 0;
  gateway.setCaller(async (name, args) => { calls.push([name, args]); const a = map[name]; const v = Array.isArray(a) ? a.shift() : a; if (v instanceof Error) throw v; return JSON.stringify(v ?? {}); });
}
const id = 's0123456789ab';

test('Film: Drehbuch holen, dann Stueck fuer Stueck liefern bis fertig', async () => {
  film.reset(async () => {});
  answers({ photos_film: { film: 'f1' }, photos_film_step: [{ delivered: true }, { idle: true }, { retry: true }, new Error('weg'), { done: true }] });
  await film.handle(id);
  assert.deepEqual(calls[0], ['photos_film', { show: id }]);
  assert.equal(calls.filter((c) => c[0] === 'photos_film_step').length, 5);
  assert.ok(film.lastActive() > 0);
  assert.equal(film.handle('a0123456789ab'), null, 'albums stay a picture show');
  answers({ photos_film: { error: 'empty' } }); await film.handle('seriesski');
  assert.equal(calls.length, 1);
  answers({ photos_film: new Error('weg') }); await film.handle('own0123456789ab');
  answers({ photos_film: { film: 'f2' }, photos_film_step: new Error('weg') }); await film.handle(id);
  assert.equal(calls.length, 5, 'gives up after four failures');
});

test('Film: eine pausierte Schau gilt als laufend, Beenden bricht die Schleife ab', async () => {
  film.reset(async () => {});
  let before = 0;
  answers({ photos_film: { film: 'f1' }, photos_film_step: [{ idle: true, active: true }, { done: true }] });
  const running = film.handle(id); before = film.lastActive();
  await new Promise((r) => setTimeout(r, 5));
  await running;
  assert.ok(film.lastActive() >= before);
  let steps = 0;
  gateway.setCaller(async (name, args) => { calls.push([name, args]); if (name === 'photos_film_step' && ++steps === 2) await film.handle('stop'); return name === 'photos_film' ? '{"film":"f"}' : '{"idle":true,"active":true}'; });
  calls.length = 0;
  await film.handle(id);
  assert.equal(steps, 2); assert.equal(film.lastActive(), 0);
  assert.ok(calls.some((c) => c[0] === 'photos_film' && c[1].show === 'stop'));
});

test('Film: ein Start wartet, bis das Beenden davor angekommen ist', async () => {
  film.reset(async () => {});
  const sent = []; let arrived;
  gateway.setCaller(async (name, args) => { sent.push(args.show); if (args.show === 'stop') await new Promise((r) => { arrived = r; }); return '{}'; });
  const stop = film.handle('stop'); const start = film.handle(id);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ['stop']);
  arrived(); await stop; await start;
  assert.deepEqual(sent, ['stop', id]);
});

test('Film: ein neuer Film loest den alten ab', async () => {
  film.reset(async () => {});
  let steps = 0;
  gateway.setCaller(async (name) => { if (name === 'photos_film') return '{"film":"f"}'; if (++steps === 3) film.reset(); return '{"idle":true}'; });
  await film.handle(id);
  assert.equal(steps, 3);
});

test('Nachtarbeit: Clips von 22 bis 6 Uhr, nie waehrend einer Schau, ein laufender Schnitt wird abgewartet', async () => {
  film.reset();
  assert.deepEqual([21, 22, 3, 6, 12].map(prep.inWindow), [false, true, true, false, false]);
  answers({ photos_film_prepare: [{ working: true }, { rendered: true }, { done: true }, { paused: true }, new Error('weg')] });
  assert.equal(await prep.round(12), 300000); assert.equal(calls.length, 0);
  assert.equal(await prep.round(23), 10000); assert.equal(prep.isWorking(), true);
  assert.equal(await prep.round(6), 120000, 'followed to the end after the window');
  assert.equal(await prep.round(23), 7200000);
  assert.equal(await prep.round(23), 300000);
  assert.equal(await prep.round(23), 600000);
  answers({ photos_film_prepare: [{ photos: 40 }, { headers: 15 }] });
  assert.equal(await prep.round(23), 30000, 'pictures and headers are light work'); assert.equal(await prep.round(23), 30000);
  answers({ photos_film: { error: 'empty' } }); await film.handle(id); calls.length = 0;
  assert.equal(await prep.round(23), 300000); assert.equal(calls.length, 0);
});

test('Nachtarbeit: Gesichtsindex und Clips teilen sich die Synology, nie gleichzeitig', async () => {
  film.reset();
  const night = new Date('2026-12-26T23:30:00Z');
  answers({ photos_film_prepare: [{ working: true }, { rendered: true }], faces_index_step: { faces: 1 } });
  indexer.resetTurns();
  assert.ok(await indexer.turn(night) > 0);
  assert.deepEqual(calls.map((c) => c[0]), ['photos_film_prepare'], 'no index step while a video is being cut');
  indexer.resetTurns(); calls.length = 0;
  await indexer.turn(night);
  assert.deepEqual(calls.map((c) => c[0]), ['photos_film_prepare', 'faces_index_step']);
});

test('Die Bitte des Beamers startet den Film im Hintergrund', async () => {
  film.reset(async () => {});
  answers({ beamer_menu_requests: [[{ kind: 'film', id }]], photos_film: { error: 'empty' } });
  const bridge = require('../lib/menu-bridge');
  await bridge.tick(require('../routes/beamer').buildRouter().commands);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.at(-1), ['photos_film', { show: id }]);
});
