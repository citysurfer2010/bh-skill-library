'use strict';
/**
 * DMS (22.12.2026): upload in the DMS, POST /api/documents/upload: one file per request (raw body), into „DMS Eingang/Upload“, processed at once in the
 * background by the same step as the mail leftovers, channel upload, duplicates, lost answer, run going, photos, finance exactly once (never for mail).
 * Data made up (Erika Mustermann, Muster Heizung GmbH).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const sharp = require('sharp');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');
const intake = require('../lib/intake');
const cleanup = require('../lib/mail-cleanup');
const upload = require('../lib/upload-intake'); const queue = require('../lib/drop-queue'); const kinds = require('../lib/file-kinds');
const financeHandover = require('../lib/finance-handover');
const { getDb } = require('../lib/db');
const split = require('../lib/split'); const filing = require('../lib/filing'); const { PDFDocument } = require('pdf-lib');
queue.retry.ms = 20; // a round that finds the person's run going waits this long (30 s in production), at most 10 times

const { drive, seen, calls, json } = fx;
before(fx.setup); after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

const ME = 'admin@beispiel.de';
const bytes = (id) => Buffer.from(`%PDF-1.4 ${id}`);
const key = (id) => crypto.createHash('sha256').update(bytes(id)).digest('hex').slice(0, 16);
const uploadFolder = () => Object.entries(drive).find(([, f]) => f.name === 'Upload' && f.parent === 'INBOX00001')?.[0];
const post = (buf, name, over) => fetch(`${fx.t.base}/api/documents/upload`, { method: 'POST', headers: { 'x-user-email': ME, 'x-user-role': 'admin', origin: fx.t.base, 'x-file-name': encodeURIComponent(name || 'x.pdf'), 'content-type': 'application/octet-stream' }, body: buf, ...over });
const uploads = () => calls.filter(([n]) => n === 'google_drive_upload_file').length;
const doc = (n) => json(`/api/documents/${n}`);
const answer = (k, subject) => { fx.ANSWERS[k] = { category: 'immobilien', doc_type: 'invoice', subject, sender: 'Muster Heizung GmbH', sender_iban: 'DE02 1203 0000 0000 2020 51', date: '2026-11-03', invoice_no: `R-${k}`, gross: '119,00', units: ['Musterstraße 1, Wohnung 10'], to_pay: true }; };
for (const [k, s] of [['up1', 'Heizungswartung'], ['up2', 'Schornsteinfeger'], ['up3', 'Winterdienst'], ['up4', 'Dach'], ['ph1', 'Garten'], ['orph', 'Wartung'], ['st1', 'Aufzug'], ['st2', 'Hausmeister'], ['st3', 'Reinigung'], ['st4', 'Brandschutz'], ['st5', 'Treppenhaus'], ['st6', 'Gartenpflege'], ['st7', 'Notdienst'], ['mx', 'Mail'], ['rt', 'Retry'], ['cc', 'Gleichzeitig']]) answer(k, s);

test('Dateityp aus den ersten Bytes, Name bereinigt (NFC, kein Pfad, Endung zum Typ)', () => {
  const heic = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic')]); const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
  assert.equal(kinds.sniff(bytes('a')).mime, 'application/pdf'); assert.equal(kinds.sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).mime, 'image/jpeg');
  assert.equal(kinds.sniff(heic).mime, 'image/heic'); assert.equal(kinds.sniff(webp).mime, 'image/webp'); assert.equal(kinds.sniff(Buffer.from('49492a00', 'hex')).mime, 'image/tiff');
  assert.equal(kinds.sniff(Buffer.from('PK\x03\x04 Word')), null); assert.equal(kinds.sniff(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavif')])), null);
  const pdf = kinds.sniff(bytes('a')); const jpg = kinds.sniff(Buffer.from([0xff, 0xd8, 0xff]));
  assert.equal(kinds.cleanName('Mu\u0308ller Rechnung.PDF', pdf), 'Müller Rechnung.pdf', 'NFC, extension lower case'); assert.equal('Mu\u0308ller'.length, 7);
  assert.equal(kinds.cleanName('../../etc/passwd', pdf), '-..-etc-passwd.pdf'); assert.equal(kinds.cleanName('', pdf), 'Upload.pdf'); assert.equal(kinds.cleanName('.pdf', pdf), 'Upload.pdf');
  assert.equal(kinds.cleanName('IMG_1.jpeg', jpg), 'IMG_1.jpeg'); assert.equal(kinds.cleanName('Scan.txt', pdf), 'Scan.pdf'); assert.equal(kinds.cleanName('Rechnung Nr.12', pdf), 'Rechnung Nr.12.pdf');
  assert.equal(kinds.cleanName(`${'ä'.repeat(300)}.pdf`, pdf).length, kinds.MAX_NAME); assert.match(kinds.cleanName('a\u0000b\nc.pdf', pdf), /^a-b-c\.pdf$/); assert.equal(kinds.cleanName('a\u200bb\u202e.pdf', pdf), 'ab.pdf', 'invisible format characters go');
});

test('Eingabe: ohne Eingangsordner 409, Typ 415, leer 400, zu groß 413, Name mit Sonderzeichen', async () => {
  const none = await post(bytes('up1'), 'x.pdf', { headers: { 'x-user-email': 'erika@beispiel.de', 'x-user-role': 'admin', origin: fx.t.base, 'x-file-name': 'x.pdf' } });
  assert.equal(none.status, 409); assert.match((await none.json()).error, /Eingangsordner/);
  await json('/api/watch', { method: 'PUT', body: { inbox: 'https://drive.google.com/drive/folders/INBOX00001', active: true } });
  const bad = async (buf, status, re, name) => { const r = await post(buf, name); assert.equal(r.status, status); assert.match((await r.json()).error, re); };
  await bad(Buffer.from('PK\x03\x04 Word'), 415, /Nur PDF/, 'a.docx');
  await bad(Buffer.alloc(0), 400, /leer/);
  await bad(Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(30 * 1024 * 1024)]), 413, /30 MB/);
  assert.equal(uploads(), 0);
  const heic = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmif1'), Buffer.alloc(8)]);
  assert.equal(upload.check({ name: 'IMG 1.JPG', bytes: heic }).name, 'IMG 1.heic', 'the content decides, not the name');
});

test('Datei: ins Drive „Upload“, Antwort vor der Verarbeitung, danach abgelegt, Kanal Hochgeladen, Finanzen einmal', async () => {
  fx.chatDelay = 250;
  const r = await post(bytes('up1'), 'Rechnung Müller (1) ä.pdf');
  assert.equal(r.status, 201); const out = await r.json();
  assert.match(out.number, /^D\d{6}$/); assert.equal(out.duplicate, false); assert.equal(out.in_progress, true); assert.equal(out.status, 'error');
  const d0 = await doc(out.number); assert.equal(d0.in_progress, true, 'the list shows it as „In Arbeit“'); assert.equal(d0.channel, 'upload'); assert.equal(seen.finance.length, 0, 'the answer came before the work');
  const up = calls.find(([n]) => n === 'google_drive_upload_file');
  assert.equal(up[1].parentId, uploadFolder(), 'into „DMS Eingang/Upload“, never the inbox itself'); assert.notEqual(up[1].parentId, 'INBOX00001'); assert.equal(up[1].fileName, `${key('up1')}_Rechnung Müller (1) ä.pdf`);
  await queue.settled(ME); fx.chatDelay = 0;
  const d = await doc(out.number);
  assert.equal(d.status, 'filed'); assert.equal(d.in_progress, false); assert.equal(d.channel, 'upload'); assert.equal(d.channel_label, 'Hochgeladen'); assert.equal(d.source_ref, `upload:${key('up1')}`); assert.equal(d.mail_id, '');
  assert.equal(d.folder_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026'); assert.equal(d.sender_contact, 'C000007');
  assert.equal(d.finance_sent, 1); assert.equal(seen.finance.length, 1); assert.ok(d.links.some((l) => l.kind === 'payment' && l.ref === '42'));
  assert.equal(drive[Object.keys(drive).find((k) => drive[k].parent && drive[k].name === d.file_name)].name, d.file_name);
  assert.equal((await json('/api/dms-meta')).channels.upload, 'Hochgeladen');
});

test('Dublette: gleicher Inhalt (auch anderer Name) ergibt kein zweites Dokument und kein zweites Hochladen', async () => {
  const before = uploads(); const first = documents.bySourceRef(`upload:${key('up1')}`, ME);
  const r = await post(bytes('up1'), 'Anderer Name.pdf'); assert.equal(r.status, 200);
  const out = await r.json(); assert.equal(out.duplicate, true); assert.equal(out.number, first.number); assert.equal(uploads(), before);
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM documents WHERE content_hash = ?').get(first.content_hash).n, 1);
  const inbox = documents.create({ drive_id: 'INB-X', file_name: 'aus-dem-eingang.pdf', content_hash: crypto.createHash('sha256').update(bytes('same')).digest('hex'), status: 'filed' }, ME);
  const o2 = await (await post(bytes('same'), 'same.pdf')).json(); assert.equal(o2.duplicate, true); assert.equal(o2.number, inbox.number);
  assert.match(documents.get(inbox.id).hints.join(' '), /nochmals hochgeladen/);
});

test('Antwort verloren: die Datei ist im Drive, der zweite Versuch lädt nicht nochmals hoch', async () => {
  fx.loseAnswer = true; const before = uploads();
  const lost = await post(bytes('up2'), 'up2.pdf'); assert.equal(lost.status, 502);
  const ph = documents.bySourceRef(`upload:${key('up2')}`, ME);
  assert.ok(documents.isPending(ph), 'the placeholder stays'); assert.equal(ph.problem, 'Hochladen nach Drive fehlgeschlagen'); assert.equal(ph.in_progress, false);
  const r = await post(bytes('up2'), 'up2.pdf'); assert.equal(r.status, 201); const out = await r.json();
  assert.equal(uploads(), before + 1, 'one upload in all'); assert.equal(out.number, ph.number, 'the same row');
  await queue.settled(ME); assert.equal((await doc(out.number)).status, 'filed');
  assert.equal(Object.values(drive).filter((f) => f.pdf && f.pdf.equals(bytes('up2'))).length, 1, 'one file in Drive');
});

test('Finanzen genau einmal: Fehlschlag wird nachgeholt, nie doppelt; Mail-Belege nie', async () => {
  fx.financeDown = true; const n = seen.finance.length;
  const out = await (await post(bytes('up3'), 'up3.pdf')).json(); await queue.settled(ME);
  let d = await doc(out.number); assert.equal(d.status, 'filed'); assert.equal(d.finance_sent, 0); assert.equal(d.finance_tries, 1); assert.equal(seen.finance.length, n);
  fx.financeDown = false;
  await intake.run(ME); d = await doc(out.number); assert.equal(d.finance_sent, 1, 'the next folder run makes it up'); assert.equal(seen.finance.length, n + 1);
  await intake.run(ME); await intake.run(ME); assert.equal(seen.finance.length, n + 1, 'never twice');
  const mail = { id: 1, owner: ME, channel: 'mail', mail_id: 'msgX', doc_type: 'invoice', finance_sent: 0, drive_id: 'MAILX' };
  await financeHandover.send({ email: ME, role: 'admin' }, mail, bytes('m')); await financeHandover.send({ email: ME, role: 'admin' }, { ...mail, mail_id: '' }, bytes('m'));
  assert.equal(seen.finance.length, n + 1, 'mail documents are Zottel\'s');
});

test('Lauf aktiv: nichts geht verloren, die nächste Runde nimmt die Datei', async () => {
  intake.active.add(ME);
  const out = await (await post(bytes('up4'), 'up4.pdf')).json(); await queue.settled(ME);
  assert.equal(out.in_progress, true); assert.equal((await doc(out.number)).in_progress, true, 'waits, file is in Drive');
  assert.equal((await cleanup.run(ME)).busy, true); assert.equal((await doc(out.number)).status, 'error');
  intake.active.delete(ME);
  const r = await cleanup.run(ME); assert.equal(r.filed, 1);
  assert.equal((await doc(out.number)).status, 'filed');
});

test('Stapel: sieben Dateien zugleich, alle abgelegt (höchstens 5 je Runde, dann weiter), gleiche Datei zugleich = eine Zeile', async () => {
  const ids = ['st1', 'st2', 'st3', 'st4', 'st5', 'st6', 'st7'];
  const rs = await Promise.all([...ids.map((i) => post(bytes(i), `${i}.pdf`)), post(bytes('st1'), 'st1-nochmal.pdf')]);
  const outs = await Promise.all(rs.map((r) => r.json()));
  assert.equal(outs.filter((o) => !o.duplicate).length, 7); assert.equal(outs.filter((o) => o.duplicate).length, 1); assert.equal(outs[7].number, outs[0].number);
  await queue.settled(ME);
  for (const o of outs.slice(0, 7)) assert.equal((await doc(o.number)).status, 'filed', o.number);
  assert.equal(fx.chatCalls.filter((c) => c === 'st1').length, 1, 'read once');
});

test('Foto: wird wie im Ordnerlauf zum PDF, das Original bleibt aufbewahrt', async () => {
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#ffffff' } }).png().toBuffer();
  fx.textOverride = 'Text von ph1';
  const out = await (await post(png, 'IMG_0001.png')).json(); await queue.settled(ME); fx.textOverride = null;
  assert.equal(calls.filter(([n, a]) => n === 'google_drive_upload_file' && a.mimeType === 'image/png').length, 1);
  const d = await doc(out.number); assert.equal(d.status, 'filed'); assert.equal(d.mime, 'application/pdf'); assert.match(d.file_name, /\.pdf$/); assert.ok(d.original_id, 'the photo is kept aside'); assert.equal(d.channel, 'upload');
  assert.equal(drive[d.original_id].parent && drive[drive[d.original_id].parent].name, 'Originalfotos');
});

test('Aufräumen: Datei ohne Zeile wird Upload-Dokument, Platzhalter ohne Datei nach 24 Stunden „Zu prüfen“', async () => {
  const before = seen.finance.length;
  drive.ORPHUP1 = { name: `${key('orph')}_orph.pdf`, parent: uploadFolder(), pdf: bytes('orph') };
  const r = await cleanup.run(ME); assert.equal(r.filed, 1);
  const d = documents.byDrive('ORPHUP1'); assert.equal(d.channel, 'upload'); assert.equal(d.mail_id, ''); assert.equal(seen.finance.length, before + 1, 'an upload goes to finance');
  const ph = documents.create({ drive_id: 'pending:upload:aaaaaaaaaaaaaaaa', file_name: 'weg.pdf', source_ref: 'upload:aaaaaaaaaaaaaaaa', channel: 'upload', status: 'error', problem: 'Noch nicht hochgeladen' }, ME);
  getDb().prepare('UPDATE documents SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 3600_000).toISOString(), ph.id);
  await cleanup.run(ME); const s = documents.get(ph.id);
  assert.equal(s.status, 'review'); assert.equal(s.problem, cleanup.NOT_ARRIVED_UPLOAD);
});

test('Lauf endet während der Wartezeit: die Runde versucht es nochmals und nimmt die Datei', async () => {
  intake.active.add(ME); setTimeout(() => intake.active.delete(ME), 50);
  const out = await (await post(bytes('rt'), 'rt.pdf')).json(); await queue.settled(ME);
  assert.equal(out.in_progress, true); assert.equal((await doc(out.number)).status, 'filed');
});

test('Gleiche Datei zugleich (erster Versuch gescheitert): nur ein Hochladen, die zweite Anfrage ist Dublette', async () => {
  fx.failOnce = 'google_drive_upload_file'; assert.equal((await post(bytes('cc'), 'cc.pdf')).status, 502);
  const before = uploads(); const [a, b] = await Promise.all([post(bytes('cc'), 'cc.pdf'), post(bytes('cc'), 'cc.pdf')]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]); assert.equal(uploads(), before + 1); assert.equal((await a.json()).number, (await b.json()).number);
  await queue.settled(ME);
});

test('Mail-Altdatei und Upload gleichen Inhalts: die Datei im Mail-Ordner nimmt nie den Upload-Platzhalter und geht nie an die Finanzen', async () => {
  const ph = documents.create({ drive_id: `pending:upload:${key('mx')}`, file_name: 'mx.pdf', source_ref: `upload:${key('mx')}`, channel: 'upload', status: 'error', problem: 'Noch nicht hochgeladen' }, ME);
  const mailFolder = await filing.ensure(ME, 'INBOX00001', ['Mail'], 'I:INBOX00001'); const n = seen.finance.length;
  drive.ORPHM1 = { name: `${key('mx')}_mx.pdf`, parent: mailFolder, pdf: bytes('mx') };
  const r = await cleanup.run(ME); assert.equal(r.filed, 1);
  const d = documents.byDrive('ORPHM1'); assert.equal(d.channel, 'mail'); assert.match(d.mail_id, /^orphan:/); assert.equal(d.finance_sent, 1); assert.equal(seen.finance.length, n, 'never to finance');
  assert.ok(documents.isPending(documents.get(ph.id)), 'the upload placeholder is still waiting for its own file');
  assert.equal(documents.pendingByKey(ME, key('mx'), 'mail'), null); assert.equal(documents.pendingByKey(ME, key('mx'), 'upload').id, ph.id);
  const both = documents.create({ drive_id: `pending:gmail:m:${key('mx')}`, file_name: 'm.pdf', channel: 'mail', mail_id: 'm', mail_part: `gmail:m:${key('mx')}`, status: 'error' }, ME);
  assert.equal(documents.pendingByKey(ME, key('mx')).id, both.id, 'in the inbox itself a mail placeholder wins');
});

test('Oberfläche: Knopf, Kamera, Ziehen, kein style=, kein alert, keine native Auswahl', () => {
  const fs = require('fs'); const path = require('path');
  const src = ['pages/home-page.js', 'upload-panel.js', 'api.js'].map((f) => fs.readFileSync(path.join(__dirname, '../public/components', f), 'utf8')).join('\n');
  for (const needle of ['/api/documents/upload', 'capture="environment"', 'accept="image/*,application/pdf"', 'multiple', 'dragover', 'document.addEventListener', 'Hochladen']) assert.ok(src.includes(needle), needle);
  assert.doesNotMatch(src, /style=|alert\(|confirm\(|<select/);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/css/upload.css'), 'utf8'), /var\(--bh-/);
});
