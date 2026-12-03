'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const window = {};
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'public', 'components', 'zottel-thinking.js'), 'utf8'))(window);
const T = window.ZottelThinking;

test('the waiting line changes calmly with the waiting time', () => {
  assert.strictEqual(T.calmLine(0), 'Zottel denkt nach');
  assert.strictEqual(new Set([0, 10, 30, 60].map(T.calmLine)).size, 4);
});

test('seconds only show up once the wait is noticeable', () => {
  assert.strictEqual(T.elapsed(4), '');
  assert.strictEqual(T.elapsed(12), '12 s');
  assert.strictEqual(T.elapsed(75), '1 min 15 s');
});

test('flowing text always moves on and catches up', () => {
  let shown = 0; let frames = 0;
  while (shown < 2000) { shown += T.stride(2000 - shown); frames += 1; }
  assert.ok(frames < 90, `${frames} frames`);
});

test('every area appears once, the newest last, at most five', () => {
  let trail = [];
  for (const a of ['Gmail', 'Drive', 'Gmail', 'A', 'B', 'C', 'D']) trail = T.trailAdd(trail, a, a === 'D');
  assert.deepStrictEqual(trail.map((t) => t.area), ['Gmail', 'A', 'B', 'C', 'D']);
  assert.strictEqual(trail.at(-1).failed, true);
});

test('areas read like a sentence', () => {
  assert.strictEqual(T.join(['Gmail']), 'Gmail');
  assert.strictEqual(T.join(['Gmail', 'Drive']), 'Gmail und Drive');
  assert.strictEqual(T.join(['A', 'B', 'C', 'D']), 'A, B, C und 1 weiterer');
});

test('a failed lookup stays readable and is escaped', () => {
  const html = T.trailHtml([{ area: '<b>', failed: false }, { area: 'Kalender', failed: true }], (x) => x.replace(/</g, '&lt;'));
  assert.match(html, /Nachgesehen: &lt;b>/); assert.match(html, /Kalender: hat nicht geklappt/);
  assert.strictEqual(T.trailHtml([], String), '');
});
