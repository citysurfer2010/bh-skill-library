'use strict';
/**
 * DMS (21.12.2026): long files read in several calls, missing pages, splitting long packages. Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const { ME, post, attach, pdf, doc, answers } = require('./dms-mail-helpers');
const { PDFDocument } = require('pdf-lib');
const split = require('../lib/split');
const documents = require('../lib/documents');
const cleanup = require('../lib/mail-cleanup');
const { textOf } = require('../lib/read-text');

const { drive, calls, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

const pages = (from, to, id) => Array.from({ length: to - from + 1 }, (_, i) => `Seite ${from + i}:\nText von ${id} ${from + i}`).join('\n\n');
const paged = (total, id, breakAt = 0) => (a) => {
  const from = a.fromPage; if (from === breakAt) throw new Error('Zeitueberschreitung');
  const to = Math.min(from + 7, total); return { text: pages(from, to, id), totalPages: total, nextPage: to < total ? to + 1 : null };
};

test('long files are read in several calls up to 120 pages; a failed first call is an error, no text is not', async () => {
  const ask = () => textOf({ email: ME, name: 'a.pdf', base64: 'eA==' });
  fx.textOverride = paged(19, 'x'); calls.length = 0;
  const all = await ask(); assert.equal(all.missing, ''); assert.match(all.text, /Seite 19:\nText von x 19$/);
  assert.deepEqual(calls.map(([, a]) => a.fromPage), [1, 9, 17]);
  fx.textOverride = paged(130, 'x'); const cut = await ask(); assert.match(cut.missing, /ersten 120 Seiten|ab Seite 121/); assert.doesNotMatch(cut.text, /Seite 121:/);
  fx.textOverride = paged(19, 'x', 9); assert.match((await ask()).missing, /ab Seite 9 nicht gelesen \(Zeitueberschreitung\)/);
  fx.textOverride = paged(19, 'x', 1); await assert.rejects(ask(), /Zeitueberschreitung/);
  fx.textOverride = () => { throw new Error('In der Datei wurde kein Text gefunden'); }; assert.deepEqual(await ask(), { text: '', missing: '' });
  fx.textOverride = 'einfacher Text'; assert.deepEqual(await ask(), { text: 'einfacher Text', missing: '' });
  fx.textOverride = null;
});

test('missing pages: hint and no splitting; a failed reading is tried again instead of ending as an empty document', async () => {
  const d = await PDFDocument.create(); d.addPage([203, 203]); d.addPage([204, 204]); const bytes = Buffer.from(await d.save());
  let asked = 0; split.setChat(async () => { asked += 1; return '{}'; });
  answers('h1', {}); fx.textOverride = paged(19, 'h1', 9);
  const sent = (await post(attach('msgh1', bytes))).number;
  assert.deepEqual([(await doc(sent)).status, (await doc(sent)).in_progress], ['error', true]); // tried again on its own first
  await cleanup.run(ME); await cleanup.run(ME);
  const a = await doc(sent);
  assert.equal(asked, 0); assert.match(a.hints.join(' '), /Text unvollständig: ab Seite 9/);
  fx.textOverride = paged(19, 'h2', 1);
  const b = await doc((await post(attach('msgh2', pdf('h2')))).number);
  assert.deepEqual([b.status, b.tries], ['error', 1]); assert.match(b.problem, /Zeitueberschreitung/);
  answers('h2', {}); fx.textOverride = 'Text von h2'; await cleanup.run(ME); assert.equal((await doc(b.number)).status, 'filed');
  fx.textOverride = null; split.setChat(null);
});

test('splitting a long package: the model sees the beginning of every page, the parts keep their full pages', async () => {
  const text = Array.from({ length: 20 }, (_, i) => `Seite ${i + 1}:\nAnfang${i + 1} ${'x'.repeat(4000)} Ende${i + 1}`).join('\n\n');
  let seenText = ''; split.setChat(async ({ messages }) => { seenText = messages[1].content; return JSON.stringify({ kind: 'package', what: 'ETV', extracts: [{ pages: '19-20' }] }); });
  const plan = await split.plan(text, 20); split.setChat(null);
  assert.ok(seenText.length <= 30_000); assert.match(seenText, /Seite 20:\nAnfang20 /); assert.doesNotMatch(seenText, /Ende1\b/);
  assert.match(plan.parts[0].text, /Ende20$/); assert.equal(documents.byMailPart('nichts', ME), null);
});
