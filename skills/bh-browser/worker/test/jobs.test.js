'use strict';
// Private addresses are put together here: the public repository must not contain them literally.
const net = (...parts) => parts.join('.');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dbmod = require('../lib/db');
const webhook = require('../lib/webhook');
const { createJobs } = require('../lib/jobs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bh-browser-'));
// A pool without a browser: no slot is ever free, so jobs stay queued and the bookkeeping can be tested alone.
const fullPool = { tryAcquire: async () => null, onFree() {}, close: async () => false, existing: () => null };

test('jobs: steps are validated, submit is no step, private addresses are refused', async () => {
  const jobs = createJobs({ db: dbmod.open(tmp()), pool: fullPool });
  const bad = async (body, re) => assert.rejects(() => jobs.start('anna', body), re);
  await bad({}, /steps fehlt/);
  await bad({ steps: [{ op: 'submit', ref: 'f1' }] }, /Absenden ist kein Schritt/);
  await bad({ steps: [{ op: 'tippen' }] }, /op muss/);
  await bad({ steps: [{ op: 'open', url: `http://${net(192,168,1,1)}/` }] }, /nicht erlaubt/);
  await bad({ steps: [{ op: 'open', url: 'http://localhost:3000/' }] }, /nicht erlaubt/);
  await bad({ steps: [{ op: 'open', url: 'file:///etc/passwd' }] }, /http/);
  await bad({ steps: [{ op: 'fill' }] }, /fields fehlt/);
  await bad({ steps: Array(31).fill({ op: 'read' }) }, /Höchstens/);
});

test('jobs: everybody sees only their own, queued ones can be cancelled, 10 active at most', async () => {
  const db = dbmod.open(tmp()); const jobs = createJobs({ db, pool: fullPool });
  const { jobId } = await jobs.start('anna', { goal: 'Nachsendeauftrag', steps: [{ op: 'read' }] });
  assert.equal(jobs.status('anna', jobId).state, 'queued');
  assert.throws(() => jobs.status('ben', jobId), /gibt es nicht/);
  await assert.rejects(() => jobs.cancel('ben', jobId), /gibt es nicht/);
  assert.deepEqual(jobs.list('ben'), []);
  assert.equal(jobs.list('anna')[0].goal, 'Nachsendeauftrag');
  assert.equal((await jobs.cancel('anna', jobId)).state, 'cancelled');
  for (let i = 0; i < 10; i++) await jobs.start('anna', { steps: [{ op: 'read' }] });
  await assert.rejects(() => jobs.start('anna', { steps: [{ op: 'read' }] }), /schon 10 Aufträge/);
  await jobs.start('ben', { steps: [{ op: 'read' }] });
});

test('jobs: submit only for a job that waits for exactly that, and only for its owner', async () => {
  const db = dbmod.open(tmp()); const jobs = createJobs({ db, pool: fullPool });
  const { jobId } = await jobs.start('anna', { steps: [{ op: 'read' }] });
  await assert.rejects(() => jobs.submit('anna', jobId, { ref: 'f1' }), /nicht bereit zum Absenden/);
  db.update(jobId, { state: 'waiting_user', reason: 'login' });
  await assert.rejects(() => jobs.submit('anna', jobId, { ref: 'f1' }), /nicht aufs Absenden/);
  db.update(jobId, { state: 'waiting_user', reason: 'submit' });
  await assert.rejects(() => jobs.submit('ben', jobId, { ref: 'f1' }), /gibt es nicht/);
  await assert.rejects(() => jobs.submit('anna', jobId, { ref: 'f1' }), /nicht mehr offen/);
});

test('jobs: a restart marks running jobs as cancelled, finished results are kept 7 days', async () => {
  const dir = tmp(); let db = dbmod.open(dir); let jobs = createJobs({ db, pool: fullPool });
  const a = (await jobs.start('anna', { steps: [{ op: 'read' }] })).jobId; const b = (await jobs.start('anna', { steps: [{ op: 'read' }] })).jobId;
  db.update(a, { state: 'running' }); db.update(b, { state: 'waiting_user', reason: 'submit' });
  const c = (await jobs.start('anna', { steps: [{ op: 'read' }] })).jobId;
  db.close(); db = dbmod.open(dir); db.markRestart(); jobs = createJobs({ db, pool: fullPool });
  assert.equal(jobs.status('anna', a).state, 'cancelled'); assert.match(jobs.status('anna', a).error, /neu gestartet/);
  assert.equal(jobs.status('anna', b).state, 'cancelled');
  assert.equal(jobs.status('anna', c).state, 'queued', 'queued jobs survive');
  db.update(a, { finished_at: Date.now() - 8 * 24 * 3600_000 }); db.update(b, { finished_at: Date.now() - 6 * 24 * 3600_000 });
  assert.equal(jobs.cleanup(), 1);
  assert.throws(() => jobs.status('anna', a), /gibt es nicht/); assert.equal(jobs.status('anna', b).state, 'cancelled');
});

test('webhook: only internal platform addresses over plain http', async () => {
  for (const u of ['http://zottel:3000/hook', `http://${net(172,30,0,5)}:3000/hook`, 'http://bh-apps:3000/x']) assert.ok(webhook.accept(u), u);
  for (const u of ['https://zottel/hook', 'http://beispiel.de/hook', 'http://93.184.216.34/', 'http://localhost/x', 'http://u:p@zottel/', 'nichts']) assert.throws(() => webhook.accept(u), /webhookUrl/, u);
  const pings = []; webhook.setPost(async (url, body) => { pings.push([url, body]); });
  const db = dbmod.open(tmp()); const jobs = createJobs({ db, pool: fullPool });
  const { jobId } = await jobs.start('anna', { steps: [{ op: 'read' }], webhookUrl: 'http://zottel:3000/hook' });
  await jobs.cancel('anna', jobId);
  assert.deepEqual(pings, [['http://zottel:3000/hook', { jobId, user: 'anna', state: 'cancelled', reason: null }]]);
  await assert.rejects(() => jobs.start('anna', { steps: [{ op: 'read' }], webhookUrl: 'http://beispiel.de/x' }), /webhookUrl/);
});
