'use strict';
/** Rules of the storyboard: many years, clips in their place, live pictures, faces, unknown sizes, music. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.BH_FAMILY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'film-rules-'));
const select = require('../lib/film-select.js');
const script = require('../lib/film-script.js');

let no = 0;
const photo = (part, day, extra = {}) => { no++; return { path: `/x/${no}.jpg`, part, day, taken: `${day.replace(/-/g, ':')} 12:00:00`, pixels: 12e6, faces: [], lat: 1, width: 4, height: 3, phash: (BigInt(no) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'), ...extra }; };
const clip = (part, taken, extra = {}) => ({ path: `/x/${++no}.mov`, part, taken, size: 1, rank: 0.5, meta: { ms: 6000, w: 1920, h: 1080, faces: 1, focus: [0.5, 0.5], last: true, area: [0.1, 0.2, 0.3, 0.4] }, ...extra });
const series = (parts) => ({ id: 'seriessummer', type: 'series', kind: 'summer', label: 'Sommerurlaube', parts });
const part = (year) => ({ label: `Meerort ${year}`, when: `August ${year}`, year: String(year), from: `${year}-08-01`, to: `${year}-08-09` });
const music = { src: 'film', bpm: 100, duration_ms: 249900 };

test('Viele Jahre: jedes gezeigte Kapitel hat Bilder, hoechstens 240 s', () => {
  for (const count of [20, 25, 30]) {
    const years = Array.from({ length: count }, (_, i) => 1995 + i);
    const all = years.flatMap((y, i) => Array.from({ length: 8 }, (_, d) => photo(i, `${y}-08-0${d + 1}`)));
    const clips = years.map((y, i) => clip(i, `${y}:08:04 18:00:00`));
    const { film } = script.build({ show: series(years.map(part)), photos: select.choose(all, 64, select.seeded(2)), clips, music });
    assert.ok(film.seconds <= 240, `${count}: ${film.seconds}`); assert.ok(film.scenes.length <= 55);
    const chapters = film.scenes.flatMap((s, i) => (s.type === 'chapter' ? [i] : []));
    assert.ok(chapters.length >= 2 && chapters.length <= 12);
    chapters.forEach((at, n) => {
      const inside = film.scenes.slice(at + 1, chapters[n + 1] ?? -1);
      assert.ok(inside.filter((s) => s.type !== 'clip').reduce((sum, s) => sum + s.media.length, 0) >= 2, `${count}: ${film.scenes[at].text}`);
    });
    assert.ok(film.scenes[chapters[0]].text.startsWith('1995')); assert.ok(film.scenes[chapters.at(-1)].text.endsWith(String(years.at(-1))));
  }
});

test('Kapitelbild ist nie gleich dem folgenden Bild, auch nach dem Kuerzen', () => {
  for (let count = 6; count <= 25; count++) {
    const all = Array.from({ length: count }, (_, i) => Array.from({ length: 3 + (i % 6) }, (_, d) => photo(i, `${2000 + i}-08-0${d + 1}`, d % 3 === 2 ? { width: 3, height: 4 } : {}))).flat();
    const clips = Array.from({ length: count }, (_, i) => clip(i, `${2000 + i}:08:02 18:00:00`, i % 2 ? { live_of: all.find((p) => p.part === i).path } : {}));
    for (const bpm of [0, 100]) {
      const { film, sources } = script.build({ show: series(Array.from({ length: count }, (_, i) => part(2000 + i))), photos: select.choose(all, 64, select.seeded(count)), clips, music: bpm ? music : null });
      film.scenes.forEach((s, i) => {
        if (s.type !== 'chapter') return;
        const next = film.scenes[i + 1].media.map((k) => sources[k].path);
        assert.equal(s.media.length, 1); assert.equal(next.includes(sources[s.media[0]].path), false, `${count} years: ${s.text}`);
      });
    }
  }
});

test('Clips stehen zeitlich richtig, die Ortsangabe wechselt nur mit dem Ereignis', () => {
  const all = [0, 1, 2].flatMap((p) => Array.from({ length: 8 }, (_, d) => photo(p, `2024-0${p + 1}-0${d + 1}`)));
  const clips = [0, 1, 2].flatMap((p) => [clip(p, `2024:0${p + 1}:03 13:00:00`), clip(p, `2024:0${p + 1}:07 13:00:00`)]);
  const parts = [part(2024), { ...part(2024), label: 'Musterdorf' }, { ...part(2024), label: 'Musterstadt' }];
  const { film, sources } = script.build({ show: series(parts), photos: all, clips, music });
  const taken = new Map([...all, ...clips].map((x) => [x.path, x.taken]));
  const order = film.scenes.filter((s) => !['title', 'end', 'chapter'].includes(s.type)).map((s) => taken.get(sources[s.media[0]].path));
  assert.deepEqual(order, [...order].sort()); assert.ok(film.scenes.some((s) => s.type === 'clip'));
  const captions = film.scenes.map((s) => s.caption).filter(Boolean);
  assert.equal(captions.length, 3); assert.equal(new Set(captions).size, 3);
  assert.equal(film.scenes.at(-1).text, 'Bis zum nächsten Mal');
});

test('Live-Bild ersetzt sein Foto ueberall; Titel und Schluss bleiben stehen', () => {
  const all = Array.from({ length: 12 }, (_, d) => photo(0, '2024-08-01', { width: 3, height: 4, taken: `2024:08:01 10:${String(d).padStart(2, '0')}:00` }));
  const wide = [photo(0, '2024-08-02'), photo(0, '2024-08-02', { faces: [{ x: 0.1, y: 0.2, w: 0.1, h: 0.2 }, { x: 0.6, y: 0.3, w: 0.2, h: 0.2 }] })];
  const clips = [clip(0, all[1].taken, { live_of: all[1].path }), ...wide.map((w) => clip(0, w.taken, { live_of: w.path }))];
  const { film, sources } = script.build({ show: { id: 's1', type: 'event', kind: 'summer', label: 'Meerort', parts: [part(2024)] }, photos: [...all, ...wide], clips });
  const shown = sources.filter((s) => s.type === 'photo').map((s) => s.path);
  assert.equal(shown.includes(all[1].path), false, 'the still of the live picture is not shown beside it');
  assert.equal(film.media.filter((m) => m.type === 'clip').length, 1, 'title and end pictures do not move');
  const live = film.media.find((m) => m.type === 'clip');
  assert.equal(film.media[live.still].type, 'photo'); assert.equal(sources[live.still].type, 'last');
  assert.deepEqual(live.area, [0.1, 0.2, 0.3, 0.4]);
  const title = film.media[film.scenes[0].media[0]];
  assert.deepEqual(title.area, [0.1, 0.2, 0.7, 0.3]); assert.equal(film.media[film.scenes.at(-1).media[0]].area, undefined);
});

test('Nur Hochformat: trotzdem mindestens zwei Minuten', () => {
  const all = Array.from({ length: 46 }, (_, i) => photo(0, `2024-08-${String((i % 4) + 1).padStart(2, '0')}`, { width: 3, height: 4 }));
  const { film } = script.build({ show: { id: 's1', type: 'event', kind: 'summer', label: 'Meerort', parts: [part(2024)] }, photos: all, clips: [] });
  assert.ok(film.seconds >= 120 && film.seconds <= 180, String(film.seconds));
});

test('Unbekannte Masse sind 0, Kapitelbild nicht gleich noch einmal, Scans sind willkommen', () => {
  const all = [2023, 2024].flatMap((y, i) => Array.from({ length: 6 }, (_, d) => photo(i, `${y}-08-0${d + 1}`, { width: null, height: null })));
  const { film } = script.build({ show: series([part(2023), part(2024)]), photos: all, clips: [] });
  assert.ok(film.media.every((m) => m.w === 0 && m.h === 0));
  film.scenes.forEach((s, i) => { if (s.type === 'chapter') assert.equal(film.scenes[i + 1].media.includes(s.media[0]), false); });
  const scan = photo(0, '2024-08-01', { path: '/x/Scan 1987.jpg' }); const hotel = photo(0, '2024-08-02', { path: '/x/Scandic.jpg' });
  assert.equal(select.choose([scan, hotel, photo(0, '2024-08-03', { path: '/x/Screenshot.jpg' })], 9, select.seeded(1)).length, 2);
});

test('MP3 wird an Rahmengrenzen gekuerzt, der alte Laengenhinweis faellt weg', (t) => {
  const dir = process.env.BH_FAMILY_DIR; const source = path.join(dir, 'a.mp3'); const target = path.join(dir, 'b.mp3');
  const frame = (mark = '') => { const b = Buffer.alloc(417); b.writeUInt32BE(0xFFFB9064); b.write(mark, 36, 'latin1'); return b; }; // 128 kbit/s, 44100 Hz
  const id3 = Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x04', 'latin1'), Buffer.alloc(4)]);
  fs.writeFileSync(source, Buffer.concat([id3, frame('Info'), ...Array.from({ length: 100 }, () => frame())]));
  try { execFileSync('python3', ['-I', path.join(__dirname, '../../setup/trim-mp3.py'), source, target, '1']); } catch (e) { if (e.code === 'ENOENT') return t.skip('no python3'); throw e; }
  assert.equal(fs.statSync(target).size, id3.length + 38 * 417);
  return undefined;
});
