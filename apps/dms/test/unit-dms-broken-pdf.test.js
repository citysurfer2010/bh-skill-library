'use strict';
/** DMS (21.12.2026): a damaged PDF that keeps pdf-lib computing is read in a worker with a time limit and does not stop the server. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { post, attach, doc, answers } = require('./dms-mail-helpers');
const fx = require('./dms-fixture');
const pdfWork = require('../lib/pdf-work');
const split = require('../lib/split');

const { drive, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

// pdf-lib needs about ten seconds for these 6 MB (nested dictionaries that never close), far beyond both limits, also on a fast machine
const HANGING = Buffer.from('%PDF-1.4\n' + '<<'.repeat(3_000_000));

test('the worker ends at its limit while the main thread goes on; a file pdf-lib just refuses counts as 0 pages', async () => {
  pdfWork.limits.ms = 1000;
  let ticks = 0; const beat = setInterval(() => { ticks += 1; }, 50);
  try { await assert.rejects(pdfWork.count(HANGING), (e) => e.broken && e.message === pdfWork.BROKEN); } finally { clearInterval(beat); }
  assert.ok(ticks >= 10, `the event loop kept running (${ticks})`);
  assert.equal(await split.pageCount(Buffer.from('%PDF-1.4 x')), 0);
});

test('such a mail attachment stays whole with a hint and waits for a person; the server answers meanwhile; nothing is tried again', async () => {
  pdfWork.limits.ms = 2000;
  let asked = 0; split.setChat(async () => { asked += 1; return '{}'; });
  answers('h1', { doc_type: 'correspondence' }); fx.textOverride = 'Seite 1:\nText von h1\n\nSeite 2:\nweiter';
  const posted = post(attach('msgh1', HANGING));
  await new Promise((r) => setTimeout(r, 500));
  const from = Date.now(); const health = await fetch(`${fx.t.base}/health`);
  assert.equal(health.status, 200); assert.ok(Date.now() - from < 700, `${Date.now() - from} ms`);
  const d = await doc((await posted).number);
  fx.textOverride = null; split.setChat(null);
  assert.deepEqual([d.status, d.problem, d.hints.includes(pdfWork.BROKEN), asked], ['review', pdfWork.BROKEN, true, 0]);
  const queue = require('../lib/drop-queue'); queue.resume(); await queue.settled('admin@beispiel.de');
  assert.equal((await doc(d.number)).status, 'review');
});
