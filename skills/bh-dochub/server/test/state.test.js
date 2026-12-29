'use strict';
/** The state comes from the current request only; unknown values lock what reaches other people. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { state, reset, run } = require('./fake.js');
const fake = require('./fake-dochub.js');

const { dh, count, field } = fake;
const SEND = 'POST /api/v1/sign-requests/create-with-document-roles';
const RESEND = 'POST /api/v1/sign-requests/resend-email';
const checkIn = (preview) => preview.match(/check:"([0-9a-f]{16})"/)[1];
const ready = () => { dh.roles = ['max@beispiel.de']; dh.fields = [field()]; };
test.before(fake.start);
test.after(fake.stop);
test.beforeEach(() => { reset(); fake.fresh(); });

test('withdrawn, then a new request: waiting, send is refused, the old PDF is not filed', async () => {
  ready();
  dh.docs = [{ id: 'd1', title: 'Protokoll_V000001', sr: 'sr-new', history: [{ type: 'SIGN_REQUEST_CREATE' }, { type: 'SIGN_REQUEST_VOID' }, { type: 'SIGN_REQUEST_FINALIZE', pdf: 'c-old' }] }];
  assert.match(await run('list', {}), /wartet \| Protokoll_V000001\.pdf/);
  await assert.rejects(run('send', { document: 'd1' }), /schon eine Anfrage/);
  assert.match(await run('collect', { apply: true }), /Keine fertigen/);
  dh.docs[0] = { ...dh.docs[0], done: true, history: [{ type: 'SIGN_REQUEST_CREATE' }, { type: 'SIGN_REQUEST_FINALIZE', pdf: 'c-old' }] };
  assert.match(await run('collect', { apply: true }), /nicht abgelegt, DocHub nennt kein fertiges PDF/);
  assert.equal(state.filed.length, 0);
});

test('every status has its word; an unknown one is locked', async () => {
  ready();
  const words = { IN_PROGRESS: 'wartet', PREPARING: 'in Vorbereitung', FINALIZED: 'fertig', REJECTED: 'abgelehnt', EXPIRED: 'abgelaufen', VOIDED: 'zurückgezogen', SOMETHING_NEW: 'unbekannt' };
  for (const [status, word] of Object.entries(words)) {
    dh.docs = [{ id: 'd1', title: 'A', status }];
    assert.match(await run('list', {}), new RegExp(`\\| ${word} \\| A\\.pdf`), status);
  }
  for (const tool of ['send', 'remind', 'void']) await assert.rejects(run(tool, { document: 'd1' }), /unbekannt/, tool);
  dh.docs = [{ id: 'd1', title: 'A', history: [{ type: 'SIGN_REQUEST_EXPIRED' }, { type: 'SIGN_REQUEST_CREATE' }] }];
  assert.match(await run('list', {}), /abgelaufen/);
});

test('reminders only reach people who can still sign; each person has a result', async () => {
  dh.docs = [{ id: 'd1', title: 'A', signers: ['FINALIZED', 'REJECTED', 'BOUNCE', 'WAITING', 'EMAIL_READ'].map((status) => ({ email: `${status.toLowerCase()}@beispiel.de`, status })) }];
  const preview = await run('remind', { document: 'd1' });
  assert.match(preview, /Empfänger: waiting@beispiel\.de, email_read@beispiel\.de\n/);
  dh.fail[RESEND] = 422;
  const check = checkIn(preview);
  assert.match(await run('remind', { document: 'd1', confirm: true, check }), /waiting@beispiel\.de, abgelehnt[\s\S]*email_read@beispiel\.de, abgelehnt/);
  dh.fail = { [RESEND]: 502 };
  assert.match(await run('remind', { document: 'd1', confirm: true, check }), /unklar, NICHT wiederholen/);
  await assert.rejects(run('remind', { document: 'd1', confirm: true, check }), /schon ausgeführt/);
  assert.equal(count(RESEND), 4);
});

test('a clear refusal frees the check value again', async () => {
  ready();
  const check = checkIn(await run('send', { document: 'd1' }));
  dh.fail[SEND] = 422;
  await assert.rejects(run('send', { document: 'd1', confirm: true, check }), /422/);
  dh.fail = {};
  assert.match(await run('send', { document: 'd1', confirm: true, check }), /gesendet/);
});

test('a changed version or a moved field voids the preview', async () => {
  ready();
  const check = checkIn(await run('send', { document: 'd1' }));
  const stale = () => assert.rejects(run('send', { document: 'd1', confirm: true, check }), /check passt nicht/);
  dh.updatedAt = '2027-01-02T10:00:00Z';
  await stale();
  delete dh.updatedAt;
  dh.fields = [field(0, { mbox_offset_x: 61 })];
  await stale();
  dh.fields = [field()];
  dh.page = { 'updated-at': '2027-01-02T10:00:00Z' };
  await stale();
  assert.equal(count(SEND), 0);
});

test('preview: a person without a field blocks, an old document is named, the account is not masked by stars', async () => {
  dh.roles = ['erika@beispiel.de', 'max@beispiel.de'];
  dh.fields = [field(0)];
  await assert.rejects(run('send', { document: 'd1' }), /Ohne Unterschriftsfeld: max@beispiel\.de/);
  dh.fields.push(field(1));
  const preview = await run('send', { document: 'd1' });
  assert.match(preview, /Empfänger: Kontoinhaber, max@beispiel\.de/);
  assert.match(preview, /nicht unter den letzten Vorgängen/);
  assert.doesNotMatch(preview, /\*\*\*|erfundenes-kennwort/);
});
