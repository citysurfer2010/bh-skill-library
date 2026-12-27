'use strict';
/** AI not available (lib/ai-pause.js): nothing is counted, given up or half filed; it goes on by itself. Data made up. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const llm = require('../lib/llm');
const aiPause = require('../lib/ai-pause');
const extract = require('../lib/extract');
const split = require('../lib/split');
const documents = require('../lib/documents');
const adopt = require('../lib/adopt');
const imports = require('../lib/imports');
const intake = require('../lib/intake');
const retry = require('../lib/retry');
const { getDb } = require('../lib/db');

const { drive, json } = fx;
const ME = 'admin@beispiel.de';
const tokenFile = path.join(process.env.DATA_DIR, 'token');
fs.writeFileSync(tokenFile, 'x'.repeat(20));

let gatewayState = 'ok'; let asked = 0;
const reply = (status, body) => ({ ok: status === 200, status, text: async () => JSON.stringify(body), json: async () => body });
const fetchImpl = (answer) => async () => {
  asked += 1;
  if (gatewayState === 'ok') return reply(200, { choices: [{ message: { content: answer } }] });
  if (gatewayState === 'credit') return reply(429, { error: { code: 'insufficient_quota' } });
  if (gatewayState === 'locked') return reply(502, { error: { code: 'provider_limit' } });
  return reply(Number(gatewayState), { error: {} });
};
const ask = (answer = 'ok') => llm.chat({ messages: [{ role: 'user', content: 'x' }] }, { tokenFile, fetchImpl: fetchImpl(answer) });
const back = async () => { gatewayState = 'ok'; await ask(); await aiPause.settled(); };
const reading = () => extract.setChat((args) => llm.chat(args, { tokenFile, fetchImpl: fetchImpl(JSON.stringify(fx.ANSWERS[/Text von (\w+)/.exec(args.messages[1].content)[1]])) }));
split.setChat((args) => llm.chat(args, { tokenFile, fetchImpl: fetchImpl('{"kind":"one"}') }));

const answer = (id) => { fx.ANSWERS[id] = { category: 'sonstiges_main', doc_type: 'correspondence', subject: id, sender: 'Absender Beispiel', date: '2026-12-01' }; };
const put = (id, over = {}) => { answer(id); drive[id] = { name: `${id}.pdf`, parent: 'INBOX00001', ...over }; };
const run = () => json('/api/watch/run', { method: 'POST' });
const doc = (id) => { const d = documents.byDrive(id); return d && documents.get(d.id); };
const tries = (id) => getDb().prepare('SELECT tries FROM documents WHERE drive_id = ?').get(id).tries;
const until = async (check) => { for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.ok(check()); };

before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001', active: true } }); });
after(fx.teardown);
beforeEach(async () => { reading(); await back(); for (const k of ['f1', 'f2', 'f3']) delete drive[k]; });

test('only 402, 429 and 503 pause; the credit is named only when the answer says so; a good call ends the pause', async () => {
  gatewayState = '500'; await assert.rejects(ask(), /antwortet 500/); assert.equal(aiPause.notice(), null);
  gatewayState = '429'; await assert.rejects(ask(), { aiUnavailable: true });
  assert.match(aiPause.notice().message, /^KI gerade nicht verfügbar/);
  const { since } = aiPause.notice();
  gatewayState = 'credit'; await assert.rejects(ask());
  gatewayState = '503'; await assert.rejects(ask());
  assert.match(aiPause.notice().message, /^KI-Guthaben ist leer/);
  assert.equal(aiPause.notice().since, since);
  await back(); assert.equal(aiPause.notice(), null);
  gatewayState = '402'; await assert.rejects(ask()); assert.match(aiPause.notice().message, /Guthaben/);
});

test('the inbox waits: no row, no try, no further calls; the page says why; afterwards it is filed by itself', async () => {
  put('w1'); gatewayState = 'credit';
  const first = await run();
  assert.deepEqual([first.waiting, first.error, doc('w1')], [1, undefined, null]);
  const calls = asked;
  for (let i = 0; i < 4; i += 1) await run();
  assert.equal(asked, calls);
  assert.equal(drive.w1.parent, 'INBOX00001');
  assert.match((await json('/api/documents')).ai.message, /Guthaben/);
  await back();
  assert.equal(doc('w1').status, 'filed');
  assert.equal((await json('/api/documents')).ai, null);
});

test('a scan of several pages is never filed unsplit because the AI is missing', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage(); pdf.addPage();
  put('s1', { pdf: Buffer.from(await pdf.save()), text: 'Seite 1:\nText von s1\n\nSeite 2:\nzweite Seite' });
  extract.setChat(async () => JSON.stringify(fx.ANSWERS.s1)); // only the splitting fails
  gatewayState = '429';
  assert.equal((await run()).waiting, 1);
  assert.equal(doc('s1'), null);
  await back();
  assert.equal(doc('s1').status, 'filed');
});

test('a row that waits keeps its tries, also one already tried twice', async () => {
  put('w2'); gatewayState = '429';
  documents.create({ drive_id: 'w2', file_name: 'w2.pdf', status: 'error', problem: 'Noch nicht gelesen' }, ME);
  getDb().prepare("UPDATE documents SET tries = 3 WHERE drive_id = 'w2'").run();
  await assert.rejects(ask());
  await run();
  assert.deepEqual([doc('w2').status, tries('w2')], ['error', 3]);
  getDb().prepare("UPDATE documents SET tries = 2 WHERE drive_id = 'w2'").run();
  await back();
  assert.equal(doc('w2').status, 'filed');
});

test('documents that hang with the old 429 problem are read again after the hourly check; „Erneut prüfen“ is refused during a pause', async () => {
  put('o1'); put('o2', { parent: 'LOOSE00001' });
  const hang = (id, status) => documents.create({ drive_id: id, file_name: `${id}.pdf`, status, problem: 'Nach 3 Versuchen nicht lesbar: LLM-Gateway antwortet 429' }, ME);
  const one = hang('o1', 'review');
  gatewayState = '429'; await assert.rejects(ask());
  assert.throws(() => retry.start({ email: ME, role: 'admin' }, documents.get(one.id)), /nicht verfügbar/);
  await back(); await retry.settled(ME);
  assert.equal(doc('o1').status, 'filed');
  hang('o2', 'error');
  let checks = 0;
  await aiPause.tick(Date.now() + 2 * 3600_000, async () => { checks += 1; return true; });
  await retry.settled(ME);
  assert.deepEqual([checks, doc('o2').status], [1, 'filed']);
});

test('the check: every 10 minutes without credit, sooner after a short limit, else once an hour without a good call', async () => {
  let checks = 0; const check = async () => { checks += 1; return false; };
  const min = 60_000;
  await aiPause.tick(Date.now() + 30 * min, check); assert.equal(checks, 0);
  gatewayState = 'credit'; await assert.rejects(ask());
  await aiPause.tick(Date.now() + 9 * min, check); assert.equal(checks, 0);
  await aiPause.tick(Date.now() + 11 * min, check); assert.equal(checks, 1);
  await back(); gatewayState = 'locked'; await assert.rejects(ask(), { aiUnavailable: true });
  await aiPause.tick(Date.now() + 1.5 * min, check); await aiPause.tick(Date.now() + 1.5 * min, check); assert.equal(checks, 2);
  await aiPause.tick(Date.now() + 2.5 * min, check); assert.equal(checks, 3);
  await back();
  await aiPause.tick(Date.now() + 3 * 3600_000); // the real probe: no gateway here, nothing changes
  assert.equal(aiPause.notice(), null);
});

test('a takeover waits at the same file and goes on there', async () => {
  answer('a1'); answer('i1'); drive.a1 = { name: 'a1.pdf', parent: 'O1' };
  drive.IMPORT0001 = { name: 'Verarbeitet', folder: true }; drive.i1 = { name: 'i1.pdf', parent: 'IMPORT0001' };
  gatewayState = 'credit';
  await adopt.adopt(ME, { files: [{ id: 'a1', path: 'Wohnungen' }], unit: 'U-10' });
  await imports.scan(ME, 'IMPORT0001');
  await until(() => aiPause.notice());
  assert.deepEqual([adopt.job(ME).running, adopt.job(ME).done, imports.job(ME).running, imports.job(ME).done], [true, 0, true, 0]);
  await back();
  const [a, i] = [await adopt.wait(ME), await imports.wait(ME)];
  assert.deepEqual([a.adopted, a.failed, i.done, i.failed], [1, 0, 1, 0]);
  assert.equal(doc('i1').status, 'new');
});

test('a file that always runs into the limit does not hold up the takeover for ever', async () => {
  let runs = 0;
  await assert.rejects(aiPause.patiently(async () => { runs += 1; setImmediate(() => { back(); }); gatewayState = '429'; return ask(); }), { aiUnavailable: true });
  assert.equal(runs, 4); await back();
});

test('a handed-over file waits in its folder', async () => {
  gatewayState = '429'; await assert.rejects(ask());
  const result = await require('../lib/mail-cleanup').run(ME);
  assert.equal(result.left, undefined);
  assert.equal(intake.active.has(ME), false);
});
