'use strict';
/** DMS (21.12.2026): large scans go to Drive and back in parts, are read by their Drive id; the fake gateway refuses requests over 16 MB. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { ME, post, attach, doc, answers } = require('./dms-mail-helpers');
const fx = require('./dms-fixture');
const transfer = require('../lib/drive-transfer');
const { textOf } = require('../lib/read-text');
const { PDFDocument } = require('pdf-lib');

const { drive, calls, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

/** a real one-page PDF of about mb MB (a stream of random bytes, like the picture of a scan) */
async function scan(id, mb) {
  const d = await PDFDocument.create(); d.addPage([200, 200]); d.setTitle(id);
  d.context.register(d.context.stream(crypto.randomBytes(Math.round(mb * 1024 * 1024))));
  return Buffer.from(await d.save({ useObjectStreams: false }));
}
const same = (a, b) => assert.ok(a.equals(b), 'the same bytes');
const names = () => calls.map(([n, a]) => (n === 'google_drive_uploadLarge' ? `large:${a.action}` : n));

test('a 19 MB scan from a mail: up in parts, back in parts, read by its Drive id, filed', async () => {
  const id = 'big'; const bytes = await scan(id, 19.1); calls.length = 0;
  answers(id, { doc_type: 'correspondence' }); fx.textOverride = `Text von ${id}`;
  const out = await post(attach('msgbig', bytes));
  fx.textOverride = null;
  const d = await doc(out.number); assert.equal(d.status, 'filed', d.problem);
  same(drive[d.drive_id].pdf, bytes);
  assert.equal(names().filter((n) => n === 'large:part').length, 4); assert.ok(!names().includes('google_drive_upload_file'));
  assert.equal(calls.filter(([n]) => n === 'google_drive_pdfBytes').length, 4);
  const read = calls.find(([n]) => n === 'google_files_text')[1]; assert.equal(read.fileId, d.drive_id); assert.equal(read.base64, undefined);
});

test('29 MB: a part whose answer gets lost is sent again, the whole lost answer is found by name', async () => {
  const bytes = await scan('huge', 29);
  fx.breakPart = 3;
  const up = await transfer.put(ME, { bytes, name: 'huge.pdf', parentId: 'INBOX00001', mime: 'application/pdf' });
  same(drive[up.id].pdf, bytes);
  same((await transfer.get(ME, up.id)).bytes, bytes);
  answers('lost', { doc_type: 'correspondence' }); const other = await scan('lost', 9); fx.textOverride = 'Text von lost'; fx.loseAnswer = true;
  await post(attach('msglost', other));
  const again = await post(attach('msglost', other));
  fx.textOverride = null;
  assert.equal((await doc(again.number)).status, 'filed');
  assert.equal(Object.values(drive).filter((f) => f.pdf?.equals(other)).length, 1, 'no second file');
});

test('a part that never gets through ends the upload with an error', async () => {
  const real = fx.failOnce; let n = 0;
  const gateway = require('../lib/gateway'); const callTool = gateway.callTool;
  gateway.callTool = async (email, name, a) => { if (a.action === 'part') { n += 1; throw new Error('Netz weg'); } return callTool(email, name, a); };
  try { await assert.rejects(transfer.put(ME, { bytes: await scan('x', 9), name: 'x.pdf', parentId: 'INBOX00001' }), /Netz weg/); } finally { gateway.callTool = callTool; fx.failOnce = real; }
  assert.equal(n, 3);
});

test('a large PDF that is not in Drive is read page by page', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([301, 200]); pdf.addPage([302, 200]);
  const small = Buffer.from(await pdf.save()); const base64 = Buffer.concat([small, Buffer.alloc(11 * 1024 * 1024, 10)]).toString('base64');
  let page = 0; fx.textOverride = () => `Seite 1:\nBlatt ${page += 1}`;
  const r = await textOf({ email: ME, name: 'foto.pdf', base64 });
  fx.textOverride = null;
  assert.deepEqual(r, { text: 'Seite 1:\nBlatt 1\n\nSeite 2:\nBlatt 2', missing: '' });
});

test('WEG papers without a flat number: one flat in the house gets it, several get the building, unclear waits', async () => {
  const apps = require('../lib/apps'); const real = apps.units; const realMatch = apps.matchUnit;
  answers('w1', { category: 'immobilien', doc_type: 'meeting_minutes', units: ['Musterstraße 1'] });
  apps.matchUnit = async () => null; apps.units = async () => [{ unit_key: 'x', label: 'Musterstraße 1, WE 10' }];
  try {
    const a = await doc((await post(attach('msgw1', Buffer.from('%PDF-1.4 w1')))).number); assert.deepEqual([a.links.map((l) => l.ref), a.status], [['x'], 'filed']);
    apps.units = async () => [{ unit_key: 'x', label: 'Musterstraße 1, WE 10' }, { unit_key: 'y', label: 'Musterstraße 1, WE 11' }];
    answers('w2', { category: 'immobilien', doc_type: 'business_plan', units: ['Musterstraße 1'] });
    const b = await doc((await post(attach('msgw2', Buffer.from('%PDF-1.4 w2')))).number); assert.deepEqual([b.links.map((l) => l.kind), b.status], [['building'], 'filed']);
    answers('w3', { category: 'immobilien', doc_type: 'hoa_statement', units: ['Musterstraße 1, Wohnung 99'] });
    const c = await doc((await post(attach('msgw3', Buffer.from('%PDF-1.4 w3')))).number); assert.deepEqual([c.links, c.status], [[], 'review']);
    answers('w4', { category: 'immobilien', doc_type: 'heating_costs', units: ['Musterstraße 1'] });
    assert.equal((await doc((await post(attach('msgw4', Buffer.from('%PDF-1.4 w4')))).number)).status, 'review', 'Heizkosten belong to one flat');
  } finally { apps.units = real; apps.matchUnit = realMatch; }
});
