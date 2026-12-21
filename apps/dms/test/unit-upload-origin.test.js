'use strict';
/**
 * DMS (22.12.2026): the key of the file a document was made from (origin_key) and shells of files that are gone: a split file put in again is a duplicate (finance once per part),
 * a never-read row whose file is gone is taken over by the same file instead of being its duplicate. Data made up (Muster Heizung GmbH).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const documents = require('../lib/documents'); const intake = require('../lib/intake'); const upload = require('../lib/upload-intake'); const split = require('../lib/split');
const { getDb } = require('../lib/db');

const { drive, seen, calls, json } = fx;
before(fx.setup); after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];
const ME = 'admin@beispiel.de';
const bytes = (id) => Buffer.from(`%PDF-1.4 ${id}`);
const key = (id) => crypto.createHash('sha256').update(bytes(id)).digest('hex').slice(0, 16);
const post = (buf, name) => fetch(`${fx.t.base}/api/documents/upload`, { method: 'POST', headers: { 'x-user-email': ME, 'x-user-role': 'admin', origin: fx.t.base, 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: buf });
const uploads = () => calls.filter(([n]) => n === 'google_drive_upload_file').length;
for (const k of ['hk1', 'hk2', 'mh', 'sp1', 'sp2']) fx.ANSWERS[k] = { category: 'immobilien', doc_type: 'invoice', subject: k, sender: 'Muster Heizung GmbH', date: '2026-11-03', invoice_no: `R-${k}`, gross: '119,00', units: ['Musterstraße 1, Wohnung 10'], to_pay: true };

test('Eingang einrichten', async () => { await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001', active: true } }); });

test('Fehlerdatei gelöscht und neu eingelegt (Ordnerlauf und Upload): die leere Zeile wird übernommen, keine Dublette, Finanzen einmal', async () => {
  const sha = (id) => crypto.createHash('sha256').update(bytes(id)).digest('hex'); const n = seen.finance.length;
  const husk = (id, over) => documents.create({ drive_id: `GONE-${id}`, file_name: `${id}.pdf`, content_hash: sha(id), origin_key: key(id), status: 'error', problem: 'Datei nicht gefunden', ...over }, ME);
  const h1 = husk('hk1', { channel: 'drive_inbox' }); getDb().prepare('UPDATE documents SET tries = 2 WHERE id = ?').run(h1.id);
  drive.HK1 = { name: 'hk1.pdf', parent: 'INBOX00001', pdf: bytes('hk1') }; await intake.run(ME); await upload.settled(ME);
  const d1 = documents.get(h1.id); assert.equal(d1.status, 'filed'); assert.equal(d1.finance_sent, 1); assert.equal(d1.tries, 0); assert.equal(seen.finance.length, n + 1); assert.equal(getDb().prepare('SELECT COUNT(*) n FROM documents WHERE origin_key = ?').get(key('hk1')).n, 1);
  const h2 = husk('hk2', { channel: 'upload', source_ref: `upload:${key('hk2')}` });
  const r = await post(bytes('hk2'), 'hk2.pdf'); assert.equal(r.status, 201); const out = await r.json(); assert.equal(out.number, h2.number); await upload.settled(ME);
  assert.equal(documents.get(h2.id).status, 'filed'); assert.equal(seen.finance.length, n + 2);
  await intake.run(ME); await intake.run(ME); assert.equal(seen.finance.length, n + 2, 'once');
  const m = husk('mh', { channel: 'mail', mail_id: 'msgmh', mail_part: `gmail:msgmh:${key('mh')}` }); // a mail shell stays a duplicate (Zottel's, never finance)
  assert.equal((await (await post(bytes('mh'), 'mh.pdf')).json()).duplicate, true); assert.equal(documents.get(m.id).drive_id, 'GONE-mh');
});

test('Geteilte Datei nochmals hochgeladen: Dublette, Finanzen je Teil genau einmal', async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([301, 301]); pdf.addPage([302, 302]); const buf = Buffer.from(await pdf.save());
  const k = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  fx.textFor[`${k}_stapel.pdf`] = 'Seite 1:\nText von sp1\n\nSeite 2:\nText von sp2';
  split.setChat(async () => JSON.stringify({ kind: 'separate', documents: [{ pages: '1', what: 'Eins' }, { pages: '2', what: 'Zwei' }] }));
  const n = seen.finance.length;
  const out = await (await post(buf, 'stapel.pdf')).json(); await upload.settled(ME);
  const parts = getDb().prepare('SELECT * FROM documents WHERE origin_key = ? ORDER BY id').all(k);
  assert.equal(parts.length, 2); assert.ok(parts.every((p) => p.channel === 'upload' && /^split:/.test(p.source_ref) && p.status === 'filed'));
  assert.equal(documents.bySourceRef(`upload:${k}`, ME), null, 'the placeholder of the original is gone'); assert.equal(seen.finance.length, n + 2);
  const before = uploads(); const again = await post(buf, 'stapel-nochmal.pdf'); assert.equal(again.status, 200);
  const dup = await again.json(); assert.equal(dup.duplicate, true); assert.equal(dup.number, parts[0].number); assert.equal(uploads(), before, 'nothing uploaded');
  await intake.run(ME); await intake.run(ME); await upload.settled(ME); assert.equal(seen.finance.length, n + 2, 'finance once per part');
  assert.ok(out.number); split.setChat(async () => JSON.stringify({ kind: 'one' }));
  drive.INB2 = { name: 'stapel-eingang.pdf', parent: 'INBOX00001', pdf: buf }; await intake.run(ME); // the same file in the inbox folder: a duplicate too, nothing new
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM documents WHERE origin_key = ?').get(k).n, 2); assert.equal(documents.byDrive('INB2'), null);
});

