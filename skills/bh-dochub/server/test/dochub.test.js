'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { state, reset, run, HOME } = require('./fake.js');
const fake = require('./fake-dochub.js');
const session = require('../lib/dochub/session.js');
const read = require('../lib/dochub/read.js');

const { dh, count, LOGIN } = fake;
const SIGN_IN = 'POST /api/v1/users/sessions/sign-in';
test.before(fake.start);
test.after(fake.stop);
test.beforeEach(() => { reset(); fake.fresh(); });
const noSecrets = (text) => assert.ok(!text.includes(LOGIN.password) && !text.includes(LOGIN.email), text);

test('only the owner reaches DocHub, and nothing is asked before that is clear', async () => {
  process.env.BH_DOCHUB_OWNER = 'max';
  await assert.rejects(session.request('GET', '/api/v1/users/current-user'), /Kontoinhaber/);
  process.env.BH_DOCHUB_OWNER = '';
  await assert.rejects(read.documents(), /nicht eingerichtet/);
  assert.equal(dh.log.length, 0);
});

test('a refused password locks until the credentials change, also after a restart', async () => {
  dh.password = 'anders';
  await assert.rejects(read.documents(), /401/);
  await assert.rejects(read.documents(), /gesperrt/);
  session.reset();
  require('../lib/dochub/guard.js').forget();
  await assert.rejects(read.documents(), /gesperrt/);
  assert.equal(count(SIGN_IN), 1);
  noSecrets(fs.readFileSync(path.join(HOME, '.config', 'bh-dochub', 'state.json'), 'utf8'));
  process.env.BH_DOCHUB_PASSWORD = dh.password = 'neues-kennwort';
  assert.deepEqual(await read.documents(), []);
});

test('one session for many reads; an expired one logs in again exactly once, a write never repeats', async () => {
  await read.documents();
  await read.documents();
  assert.equal(count(SIGN_IN), 1);
  dh.expired = 1;
  await read.documents();
  assert.equal(count(SIGN_IN), 2);
  dh.expired = 5;
  await assert.rejects(read.documents(), /401/);
  assert.equal(count(SIGN_IN), 3);
  dh.expired = 1;
  await assert.rejects(session.request('POST', '/api/v1/sign-requests/x/void', { body: {} }), /nichts wurde wiederholt/);
  assert.equal(count('POST /api/v1/sign-requests/x/void'), 1);
});

test('no output and no error carries the credentials', async () => {
  dh.fail['GET /api/v1/document-activities'] = 500;
  noSecrets(await run('list', {}));
  dh.fail = { [SIGN_IN]: 500 };
  session.reset();
  noSecrets(await run('status', {}));
  await assert.rejects(run('send', { document: 'd1' }), (e) => { noSecrets(e.message); return true; });
});

test('list and collect come from DocHub; the download host gets no cookies', async () => {
  dh.docs = [{ id: 'd1', title: 'Protokoll_V000001', done: true }, { id: 'd2', title: 'Verwaltervertrag', done: true }, { id: 'd3', title: 'Offen' }];
  const out = await run('list', {});
  assert.match(out, /Quelle: DocHub, 3 Einträge/);
  assert.match(out, /wartet \| Offen\.pdf \| documentId d3/);
  const done = await run('collect', { apply: true });
  assert.match(done, /Protokoll_V000001\.pdf .*abgelegt als D000001/);
  assert.match(done, /Verwaltervertrag\.pdf .*NICHT abgelegt/);
  assert.equal(dh.fileCookie, '');
  assert.equal(state.filed[0].key, 'dochub:doc:d1:c-d1');
});

test('prepare uploads once, adds people and fields, and sends nothing', async () => {
  const args = { source: 'abcdefghij123', signers: [{ name: 'Erika Mustermann', email: 'max@beispiel.de' }] };
  const out = await run('prepare', args);
  assert.match(out, /noch NICHT versendet/);
  assert.match(out, /2 Felder angelegt/);
  assert.match(out, /1 von 3/);
  assert.deepEqual(dh.fields.map((f) => f.attributes.ff_type), ['dhSignature', 'dhAutoDate']);
  assert.deepEqual([dh.fields[0].attributes.mbox_offset_x, dh.fields[0].attributes.mbox_offset_y], [330, 132]);
  assert.equal(dh.log.find((l) => l.route === 'POST /s3').cookie, '');
  assert.match(await run('prepare', args), /schon hochgeladen/);
  assert.equal(count('POST /s3'), 1);
  assert.equal(dh.fields.length, 2);
  assert.equal(count('POST /api/v1/sign-requests/create-with-document-roles'), 0);
});

const SEND = 'POST /api/v1/sign-requests/create-with-document-roles';
const checkIn = (preview) => preview.match(/check:"([0-9a-f]{16})"/)[1];

test('send needs the check value of exactly this preview and works once', async () => {
  dh.roles = ['max@beispiel.de'];
  dh.fields = [fake.field()];
  const preview = await run('send', { document: 'd1' });
  assert.match(preview, /Empfänger: max@beispiel\.de/);
  assert.match(preview, /Vorschau, nichts ausgeführt/);
  await assert.rejects(run('send', { document: 'd1', confirm: true }), /check passt nicht/);
  await assert.rejects(run('send', { document: 'd1', message: 'anders', confirm: true, check: checkIn(preview) }), /check passt nicht/);
  assert.equal(count(SEND), 0);
  assert.match(await run('send', { document: 'd1', confirm: true, check: checkIn(preview) }), /gesendet/);
  await assert.rejects(run('send', { document: 'd1', confirm: true, check: checkIn(preview) }), /schon ausgeführt/);
  assert.equal(count(SEND), 1);
});

test('an unclear answer is reported and never retried', async () => {
  dh.roles = ['max@beispiel.de'];
  dh.fields = [fake.field()];
  const check = checkIn(await run('send', { document: 'd1' }));
  dh.fail[SEND] = 502;
  assert.match(await run('send', { document: 'd1', confirm: true, check }), /Unklar.*NICHT wiederholen/);
  await assert.rejects(run('send', { document: 'd1', confirm: true, check }), /schon ausgeführt/);
  assert.equal(count(SEND), 1);
});

test('remind and void act only on a running request, after the preview', async () => {
  dh.docs = [{ id: 'd3', title: 'Offen' }, { id: 'd1', title: 'Fertig', done: true }];
  await assert.rejects(run('remind', { document: 'd1' }), /keine Anfrage/);
  const reminder = await run('remind', { document: 'd3' });
  await run('remind', { document: 'd3', confirm: true, check: checkIn(reminder) });
  assert.deepEqual(dh.log.find((l) => l.route === 'POST /api/v1/sign-requests/resend-email').body, { id: 'sr-d3', signer_id: 's-d3' });
  const withdrawal = await run('void', { document: 'd3' });
  assert.equal(count('POST /api/v1/sign-requests/sr-d3/void'), 0);
  assert.match(await run('void', { document: 'd3', confirm: true, check: checkIn(withdrawal) }), /Zurückgezogen/);
  assert.equal(count('POST /api/v1/sign-requests/sr-d3/void'), 1);
});
