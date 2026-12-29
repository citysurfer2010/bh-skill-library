'use strict';
/** Login pause, downloads, prepare on existing documents and odd pages. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { state, reset, run, HOME } = require('./fake.js');
const fake = require('./fake-dochub.js');
const session = require('../lib/dochub/session.js');
const read = require('../lib/dochub/read.js');
const guard = require('../lib/dochub/guard.js');

const { dh, count } = fake;
const SIGN_IN = 'POST /api/v1/users/sessions/sign-in';
const signers = [{ name: 'Erika Mustermann', email: 'max@beispiel.de' }];
const prepare = () => run('prepare', { source: 'abcdefghij123', signers });
test.before(fake.start);
test.after(fake.stop);
test.beforeEach(() => { reset(); fake.fresh(); session.config.timeoutMs = 60_000; });

test('a login that times out pauses the next attempt, also after a restart', async () => {
  session.config.timeoutMs = 200;
  dh.hang[SIGN_IN] = true;
  await assert.rejects(read.documents(), /antwortet nicht/);
  session.reset(); guard.forget(); dh.hang = {};
  await assert.rejects(read.documents(), /bremst/);
  assert.equal(count(SIGN_IN), 1);
});

test('400, 403 and 422 lock like 401', async () => {
  for (const status of [400, 403, 422]) {
    fake.fresh(); dh.fail[SIGN_IN] = status;
    await assert.rejects(read.documents(), /Gesperrt/);
    await assert.rejects(read.documents(), /gesperrt/);
    assert.equal(count(SIGN_IN), 1, String(status));
  }
});

test('no login when the pause cannot be written', async () => {
  fs.mkdirSync(path.join(HOME, '.config'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.config', 'bh-dochub'), 'a file where the folder belongs');
  await assert.rejects(read.documents(), /nicht schreibbar/);
  assert.equal(count(SIGN_IN), 0);
});

test('a download is limited while loading and a foreign host cannot lead back', async () => {
  await assert.rejects(read.finishedPdf({ compiledPdfId: 'c-d1' }, 5), /zu groß/);
  dh.pdfRedirect = fake.elsewhere('/back');
  await assert.rejects(read.finishedPdf({ compiledPdfId: 'c-d1' }, 1000), /leitet zurück/);
});

test('prepare leaves a document with a request alone and names other people', async () => {
  dh.uploaded = true;
  dh.docs = [{ id: 'doc-new', title: 'Neu' }];
  assert.match(await prepare(), /schon eine Anfrage: Personen und Felder unverändert/);
  assert.equal(count('POST /api/v1/document-roles/create-with-emails') + count('POST /api/v1/formfields/create-many'), 0);
  dh.docs = [];
  dh.roles = ['fremd@beispiel.de'];
  assert.match(await prepare(), /Außerdem schon am Dokument: fremd@beispiel\.de/);
});

test('rotated, cropped or differently sized pages get no fields', async () => {
  for (const [page, why] of [[{ orientation: 90 }, /gedreht/], [{ 'crop-left': 20 }, /zugeschnitten/], [{ width: 420 }, /andere Seitengröße/]]) {
    reset(); fake.fresh(); dh.page = page;
    const out = await prepare();
    assert.match(out, why);
    assert.match(out, /0 Felder angelegt/);
    assert.equal(dh.fields.length, 0);
  }
  assert.equal(state.files.length, 1);
});

test('equal titles stay apart, and what the DMS already has is only reported', async () => {
  dh.docs = [{ id: 'd1', title: 'Protokoll_V000001', done: true }, { id: 'd2', title: 'Protokoll_V000001', done: true }];
  assert.match(await run('status', {}), /fertig: 2[\s\S]*documentId d[12][\s\S]*documentId d[12]/);
  const out = await run('collect', { apply: true });
  assert.match(out, /abgelegt als D000001/);
  assert.match(out, /im DMS gibt es schon D000001 mit diesem Titel/);
  assert.equal(state.filed.length, 1);
});
