'use strict';
// The memory film of the Beamer app, checked without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '../../app');
const read = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
function load(context, ...files) {
  context.window = context;
  vm.createContext(context);
  files.forEach((f) => vm.runInContext(read(f), context));
  return context;
}

test('Bildausschnitt: Hochformat bleibt ganz, Querformat fuellt den Schirm ohne die Gesichter zu verlieren', () => {
  const F = load({}, 'film-frames.js').BHFilmFrames;
  const upright = F.full({ w: 810, h: 1080, faces: 1, focus: [0.5, 0.2] }, 0.45);
  assert.equal(upright.whole, true);
  assert.ok(upright.x >= 0 && upright.y >= 0 && upright.x + upright.w <= 1920 && upright.y + upright.h <= 1080);
  for (const y of [0.2, 0.3, 0.6, 0.9]) {
    const box = F.full({ w: 1440, h: 1080, faces: 2, focus: [0.5, y], area: [0.35, y - 0.06, 0.3, 0.12] }, 0.45);
    assert.equal(box.whole, false);
    assert.ok(box.x <= 0 && box.y <= 0 && box.x + box.w >= 1920 && box.y + box.h >= 1080);
    const face = box.y + y * box.h;
    assert.ok(face > 0 && face < 1080);
  }
  assert.equal(F.zone({ faces: 0 }, upright), null);
});

test('Bildausschnitt: kein Kopf wird abgeschnitten, sonst bleibt das Foto ganz', () => {
  const F = load({}, 'film-frames.js').BHFilmFrames;
  const onScreen = (m, box) => {
    const z = F.zone(m, box, box.whole ? 0.035 : F.MOVE);
    return z.x0 >= 0 && z.x1 <= 1920 && z.y0 >= 0 && z.y1 <= 1080;
  };
  // A large child in front and an adult behind; a selfie with a person high in the back.
  const family = { w: 1440, h: 1080, faces: 2, focus: [0.5, 0.6], area: [0.3, 0.1, 0.4, 0.75] };
  const selfie = { w: 1620, h: 1080, faces: 2, focus: [0.4, 0.62], area: [0.15, 0.05, 0.75, 0.85] };
  for (const m of [family, selfie]) {
    const box = F.full(m, 0.45);
    assert.equal(box.whole, true);
    assert.ok(onScreen(m, box));
  }
  // Enough room: the cut moves instead, with the rim above the upper face.
  const near = { w: 1440, h: 1080, faces: 2, focus: [0.5, 0.6], area: [0.3, 0.2, 0.4, 0.5] };
  const moved = F.full(near, 0.45);
  assert.equal(moved.whole, false);
  assert.ok(F.zone(near, moved, F.MOVE).y0 >= 79.9 && onScreen(near, moved));
  // Without the outline only a small crop is allowed.
  assert.equal(F.full({ w: 1440, h: 1080, faces: 1, focus: [0.5, 0.4] }, 0.45).whole, true);
  assert.equal(F.full({ w: 1920, h: 1080, faces: 1, focus: [0.5, 0.4] }, 0.45).whole, false);
  assert.equal(F.full({ w: 1440, h: 1080, faces: 0 }, 0.45).whole, false);
});

function fakeXhr(log, answer) {
  return function () {
    this.open = (method, url) => { this.url = url; };
    this.abort = () => {};
    this.send = () => { log.push(this.url); setImmediate(() => { Object.assign(this, answer(this.url, log.length)); this.onload(); }); };
  };
}
// Waits for a result instead of a fixed time, so that a busy machine cannot turn the test red.
async function soon(done) { for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 5)); }

test('Medien: 503 kommt noch einmal dran, 404 wird uebersprungen', async () => {
  const log = [];
  const c = load({
    setTimeout: (fn) => setImmediate(fn), clearTimeout() {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    XMLHttpRequest: fakeXhr(log, (url, n) => (url.endsWith('/1') ? { status: 404 } : n < 3 ? { status: 503 } : { status: 200, response: { size: 4 } })),
  }, 'film-frames.js', 'film-media.js');
  const media = c.BHFilmMedia('/film/f1', [{ type: 'clip' }, { type: 'clip' }], () => {});
  media.want([0, 1]);
  await soon(() => media.state(0) === 'ready' && media.state(1) === 'missing');
  assert.equal(media.state(0), 'ready');
  assert.equal(media.state(1), 'missing');
  assert.equal(media.state(7), 'missing');
});

// The controller with everything around it replaced.
function controller(answers) {
  const seen = { urls: [], sent: [], loading: [], fallback: 0, timers: [] };
  const quiet = new Proxy({}, { get: (t, name) => (name === 'loading' ? (title) => seen.loading.push(title) : () => {}) });
  const c = load({
    BHFilmStage: quiet, BHFilmScenes: {}, BHFilmFx: { has: () => false }, BHFilmSound: () => ({ stop() {}, pause() {} }),
    BH_SCREEN_URL: '/s', performance: { now: () => 0 }, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn, ms) => { if (ms < 5000) setImmediate(fn); else seen.timers.push(ms); return 1; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    XMLHttpRequest: fakeXhr(seen.urls, () => answers.shift() || { status: 404, responseText: '' }),
  }, 'film-plan.js', 'film.js');
  const hooks = { fallback: () => seen.fallback++, hold() {}, silence() {}, done() {} };
  c.BHFilm.start({ id: 'seriesski', label: 'Ski' }, (kind, id) => seen.sent.push(kind + ':' + id), hooks);
  return { seen, film: c.BHFilm };
}

test('Nur Bilderschauen laufen als Film, Alben wie bisher', () => {
  const { film } = controller([]);
  for (const id of ['seriesski', 's0123456789ab', 'own0123456789ab']) assert.equal(film.isShow(id), true, id);
  for (const id of ['a0123456789ab', 'y2025', 'all', 'next']) assert.equal(film.isShow(id), false, id);
});

test('Alter Server: zurueck zur Bilderschau Bild fuer Bild', async () => {
  const { seen } = controller([{ status: 404, responseText: 'Not found' }]);
  await soon(() => seen.fallback > 0);
  assert.deepEqual(seen.sent, ['film:seriesski']);
  assert.equal(seen.fallback, 1);
});

test('Leere Antwort und fremder Film: weiter fragen; Fehler wird angezeigt', async () => {
  const json = (o) => ({ status: 200, responseText: JSON.stringify(o) });
  const other = { id: 'f1', film: { show: 'seriessummer', scenes: [{ type: 'title' }] } };
  const { seen } = controller([json({ id: null }), json(other), json({ id: 'f2', error: 'empty' })]);
  await soon(() => seen.loading.length > 1);
  assert.equal(seen.urls.length, 3);
  assert.match(seen.urls[2], /film-wait\?after=f1/);
  assert.equal(seen.fallback, 0);
  assert.equal(seen.loading.at(-1), 'Hier gibt es keine passenden Fotos.');
});

test('App und Installation nehmen alle Film-Dateien mit, ohne neuere Browser-Funktionen', () => {
  const html = read('index.html');
  const files = fs.readdirSync(APP).filter((f) => /^film.*\.(js|css)$/.test(f));
  for (const f of files) assert.ok(html.includes(`"${f}"`), f);
  assert.match(fs.readFileSync(path.join(__dirname, '../../../../platform/beamer-dev/bh-screen-deploy'), 'utf8'), /style\.css film\.css/);
  assert.doesNotMatch(read('film.css').replace(/\/\*[\s\S]*?\*\//g, ''), /backdrop-filter|aspect-ratio|\binset:|[^-]gap:/);
  for (const f of files.filter((x) => x.endsWith('.js'))) assert.doesNotMatch(read(f), /\?\.|\?\?/, f);
});

test('Clip: sein letztes Bild kommt mit und springt ein, wenn der Clip fehlt', () => {
  const Plan = load({}, 'film-plan.js').BHFilmPlan;
  const film = { media: [{ type: 'clip', w: 9, h: 9, faces: 1, area: [0, 0, 1, 1], still: 1 }, { type: 'photo' }] };
  const last = { k: 1, meta: { type: 'photo', w: 1280, h: 720 }, bg: 'soft' };
  const loader = (have) => ({ get: (k) => have[k] || null });
  assert.deepEqual([...Plan.keys(film, { media: [0] })], [0, 1]);
  const [with_] = Plan.items(film, { media: [0] }, loader({ 0: { k: 0, meta: film.media[0] }, 1: last }));
  assert.deepEqual([with_.meta.type, with_.meta.w, with_.still, with_.bg], ['clip', 1280, last, 'soft']);
  const [stands] = Plan.items(film, { media: [0] }, loader({ 1: last }));
  assert.deepEqual([stands.meta.type, stands.k, [...stands.meta.area]], ['photo', 1, [0, 0, 1, 1]]);
  assert.equal(Plan.credit({ src: 'film', title: 'A', artist: 'B' }), 'Musik: A, B');
  assert.equal(Plan.credit({ src: 'film', title: 'A', artist: 'B', license: 'CC0' }), 'Musik: A, B (CC0)');
});

test('Gesichter: der Umriss waechst mit der Kamerafahrt, ohne Umriss ist es nur geschaetzt', () => {
  const F = load({}, 'film-frames.js').BHFilmFrames;
  const box = { x: 0, y: 0, w: 1920, h: 1080 };
  const z = F.zone({ faces: 3, focus: [0.5, 0.5], area: [0.1, 0.3, 0.8, 0.4] }, box, 0.08);
  assert.ok(z.x0 < 192 && z.x1 > 1728 && !z.guess);
  assert.equal(F.zone({ faces: 3, focus: [0.5, 0.5] }, box, 0.08).guess, true);
});

test('Musik: wer den Film beim Entpacken verlaesst, behaelt kein entpacktes Stueck', () => {
  let finish;
  const c = load({
    XMLHttpRequest: function () { this.open = () => {}; this.abort = () => {}; this.send = () => { this.status = 200; this.response = {}; this.onload(); }; },
    OfflineAudioContext: function () { this.decodeAudioData = (data, ok) => { finish = () => ok({ duration: 1 }); }; },
    AudioContext: function () {}, clearTimeout() {}, setTimeout,
  }, 'film-sound.js');
  const sound = c.BHFilmSound();
  sound.load('/music', () => assert.fail('no film to start any more'));
  sound.stop();
  finish();
  assert.equal(sound.hasMusic(), false);
});
