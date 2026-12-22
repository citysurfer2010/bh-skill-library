'use strict';
/**
 * DMS (21.12.2026): Gmail attachments from Zottel, POST /api/external/documents (act-as, not Bearer): upload into the inbox double,
 * processed at once, channel mail, duplicates over attachment and content, and: the DMS NEVER hands a mail document to finance.
 * Data made up (Erika Mustermann, Muster Heizung GmbH).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const split = require('../lib/split');
const documents = require('../lib/documents');
const cleanup = require('../lib/mail-cleanup'); // mail files are not in the inbox: leftovers are taken up there, not by the folder run
const linkDetect = require('../lib/link-detect');
const queue = require('../lib/drop-queue');
queue.retry.ms = 20;

const { drive, seen, calls, json } = fx;
before(fx.setup); after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k]; // only what the tests put into the inbox

const SECRET = 'k'.repeat(40);
const ME = 'admin@beispiel.de';
const pdf = (id) => Buffer.from(`%PDF-1.4 ${id}`).toString('base64');
const key = (content) => crypto.createHash('sha256').update(Buffer.from(`%PDF-1.4 ${content}`)).digest('hex').slice(0, 16); // the key is the content (not Gmail's attachment id)
const ref = (id, content = id) => `gmail:msg${id}:${key(content)}`;
const mailFolder = () => Object.entries(drive).find(([, f]) => f.name === 'Mail' && f.parent === 'INBOX00001')?.[0];
const body = (id, over = {}) => ({ file: { name: `${id}.pdf`, mime: 'application/pdf', base64: pdf(id) }, source_ref: ref(id),
  mail: { subject: 'Rechnung Heizungswartung', from: 'Muster Heizung GmbH <rechnung@beispiel.de>', url: `https://mail.google.com/mail/?authuser=erika%40beispiel.de#all/msg${id}` }, ...over });
// the answer comes as soon as the file is in Drive; the helper also waits for the work in the background
const send = async (b, headers = { 'x-act-as-secret': SECRET, 'x-act-as-email': ME, 'x-act-as-role': 'admin' }) => {
  const r = await fetch(`${fx.t.base}/api/external/documents`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
  await queue.settled(ME); return r;
};
const uploads = () => calls.filter(([n]) => n === 'google_drive_upload_file').length;
const doc = (n) => json(`/api/documents/${n}`);
fx.ANSWERS.m1 = { category: 'immobilien', doc_type: 'invoice', subject: 'Heizungswartung', sender: 'Muster Heizung GmbH', sender_iban: 'DE02 1203 0000 0000 2020 51', date: '2026-11-03', invoice_no: 'R-90', gross: '119,00', units: ['Musterstraße 1, Wohnung 10'], to_pay: true };
for (const [k, subject] of [['m2', 'Schornsteinfeger'], ['m3', 'Winterdienst'], ['m4', 'Dach'], ['m6', 'Garten'], ['m7', 'Aufzug'], ['orph', 'Wartung']]) fx.ANSWERS[k] = { ...fx.ANSWERS.m1, invoice_no: `R-${k}`, subject };

test('Prüfung: nur der App-Schlüssel, kein Bearer, kein Nutzer ohne Eingangsordner', async () => {
  assert.equal((await send(body('m1'), {})).status, 401);
  assert.equal((await send(body('m1'), { authorization: 'Bearer bhdms_abc' })).status, 401);
  assert.equal((await send(body('m1'), { 'x-act-as-secret': 'x'.repeat(40), 'x-act-as-email': ME })).status, 401);
  assert.equal((await send(body('m1'), { 'x-act-as-secret': 'é'.repeat(40), 'x-act-as-email': ME })).status, 401, 'same length in characters, other in bytes: refused, no crash');
  assert.equal((await send(body('m1'), { 'x-act-as-secret': SECRET })).status, 400);
  const none = await send(body('m1'), { 'x-act-as-secret': SECRET, 'x-act-as-email': 'erika@beispiel.de' });
  assert.equal(none.status, 409); assert.match((await none.json()).error, /Eingangsordner/);
  assert.equal(uploads(), 0);
  assert.equal((await fx.t.call('/api/external/documents', { method: 'POST', as: ME, role: 'admin', body: body('m1') })).status, 401); // a signed-in browser user is no app
});

test('Eingabe: Dateityp, Inhalt, Base64, Größe, Bezug, Mail-Link, Zahlungsnummer', async () => {
  await json('/api/watch', { method: 'PUT', body: { inbox: 'https://drive.google.com/drive/folders/INBOX00001', active: true } });
  const bad = async (b, status, re) => { const r = await send(b); assert.equal(r.status, status); assert.match((await r.json()).error, re); };
  await bad(body('m1', { file: { name: 'a.docx', mime: 'application/msword', base64: pdf('m1') } }), 415, /Nur PDF/);
  await bad(body('m1', { file: { name: 'a.pdf', mime: 'application/pdf', base64: Buffer.from('PK\x03\x04 kein PDF').toString('base64') } }), 415, /passt nicht/);
  await bad(body('m1', { file: { name: 'a.png', mime: 'image/png', base64: pdf('m1') } }), 415, /passt nicht/);
  await bad(body('m1', { file: { name: 'a.pdf', mime: 'application/pdf', base64: 'kein base64!' } }), 400, /Base64/);
  await bad(body('m1', { file: { name: 'a.pdf', mime: 'application/pdf', base64: '' } }), 400, /leer/);
  await bad(body('m1', { file: { name: 'a.pdf', mime: 'application/pdf', base64: Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(20 * 1024 * 1024)]).toString('base64') } }), 413, /20 MB/);
  await bad(body('m1', { source_ref: 'gmail:msgm1:rechnung.pdf' }), 400, /source_ref/);
  await bad(body('m1', { mail: { subject: 'x', url: 'https://boese.beispiel.de/x' } }), 400, /mail\.google\.com/);
  await bad(body('m1', { payment_id: 'abc' }), 400, /Zahlungsnummer/);
  await bad(body('m1', { source_ref: ref('m1', 'anderer-inhalt') }), 400, /passt nicht zum Schlüssel/);
  const heic = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic')]); // HEIC magic is accepted by the check
  assert.equal(require('../lib/mail-intake').check({ file: { name: 'x.heic', mime: 'image/heic', base64: heic.toString('base64') }, source_ref: `gmail:msgh:${crypto.createHash('sha256').update(heic).digest('hex').slice(0, 16)}` }).mime, 'image/heic');
  assert.equal(uploads(), 0);
});

test('Anhang mit Zahlung von Zottel: ins Drive, sofort abgelegt, Kanal E-Mail, Link zur Mail, nie an die Finanzen', async () => {
  const r = await send(body('m1', { payment_id: 77 }));
  assert.equal(r.status, 201); const out = await r.json();
  assert.equal(out.problem, undefined); assert.match(out.number, /^D\d{6}$/); assert.equal(out.duplicate, false); assert.equal(out.status, 'working');
  const up = calls.find(([n]) => n === 'google_drive_upload_file'); assert.equal(up[1].parentId, mailFolder(), 'into „DMS Eingang/Mail“, never the inbox itself'); assert.notEqual(up[1].parentId, 'INBOX00001'); assert.equal(up[1].fileName, `${key('m1')}_m1.pdf`);
  const d = await doc(out.number);
  assert.equal(d.channel, 'mail'); assert.equal(d.channel_label, 'E-Mail'); assert.equal(d.source_ref, ref('m1')); assert.equal(d.mail_id, 'msgm1'); assert.equal(d.mail_part, ref('m1'));
  assert.equal(d.mail_url, 'https://mail.google.com/mail/?authuser=erika%40beispiel.de#all/msgm1'); assert.equal(d.mail_subject, 'Rechnung Heizungswartung'); assert.match(d.mail_from, /Muster Heizung GmbH/);
  assert.equal(d.status, 'filed'); assert.equal(d.folder_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026'); assert.equal(d.sender_contact, 'C000007');
  assert.equal(d.finance_sent, 1); assert.ok(d.links.some((l) => l.kind === 'payment' && l.ref === '77'));
  assert.equal(seen.finance.length, 0, 'finance was not called');
  assert.equal((await json('/api/documents?q=Heizungswartung')).items[0].channel, 'mail');
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {}); // the folder run finds nothing left to do
  assert.equal((await json(`/api/documents/${out.number}`, { method: 'PATCH', body: { mail_url: 'https://x.example', mail_id: 'x', mail_part: 'y' } })).mail_id, 'msgm1'); // set by the intake only
});

test('Dublette: gleicher Anhang oder gleicher Inhalt gibt kein zweites Dokument, zwei gleichnamige Anhänge sind verschieden', async () => {
  const first = (await json('/api/documents?q=Heizungswartung')).items[0]; const n = uploads(); const all = (await json('/api/documents')).counts.all;
  const again = await send(body('m1')); assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { number: first.number, status: 'filed', duplicate: true });
  const sameFile = await send(body('m1', { source_ref: `gmail:othermsg:${key('m1')}` })); assert.equal((await sameFile.json()).number, first.number); // same content
  assert.equal(uploads(), n); assert.equal((await json('/api/documents')).counts.all, all);
  assert.match((await doc(first.number)).hints[0], /Gleicher Anhang auch in Mail/);
  // two attachments of one mail with the same name but different content (and attachment ids): two documents
  const a = await (await send(body('m2', { file: { name: 'rechnung.pdf', mime: 'application/pdf', base64: pdf('m2') } }))).json();
  const b = await (await send(body('m2', { file: { name: 'rechnung.pdf', mime: 'application/pdf', base64: pdf('m3') }, source_ref: ref('m2', 'm3') }))).json();
  assert.notEqual(a.number, b.number); assert.equal(a.duplicate, false); assert.equal(b.duplicate, false);
});

test('Nie an die Finanzen: auch ohne Zahlungsnummer, bei Wiederholung, Nachholen und Ordnerlauf', async () => {
  const out = await (await send(body('m4'))).json();
  const d = await doc(out.number); assert.equal(d.finance_sent, 1); assert.ok(!d.links.some((l) => l.kind === 'payment'));
  await send(body('m4')); await json('/api/watch/run', { method: 'POST' }); assert.equal(seen.finance.length, 0);
});

test('Mehrere zahlbare Belege aus einer Mail: Hinweis an jedem, Zahlung nur einmal', async () => {
  const a = await (await send(body('m2'))).json(); // known already
  assert.equal(a.duplicate, true);
  const x = await doc((await json('/api/documents?q=Schornsteinfeger')).items[0].number); const y = await doc((await json('/api/documents?q=Winterdienst')).items[0].number);
  for (const d of [x, y]) assert.ok(d.hints.includes('Mail enthielt mehrere Belege; Zahlung nur für einen angelegt – bitte prüfen'), d.number);
  assert.deepEqual((await doc((await json('/api/documents?q=Heizungswartung')).items[0].number)).hints.filter((h) => /mehrere Belege/.test(h)), []); // another mail: no hint
});

test('Stapel aus einer Mail: Teile erben Kanal, Mail und „gesendet“; scheitert ein Teil, bleibt es dabei (Ordnerlauf, Nachholen)', async () => {
  const mk = await PDFDocument.create(); mk.addPage([200, 200]); mk.addPage([200, 200]);
  const file = Buffer.from(await mk.save());
  const stackRef = `gmail:msgm6:${crypto.createHash('sha256').update(file).digest('hex').slice(0, 16)}`;
  fx.textFor[`${stackRef.slice(-16)}_stapel.pdf`] = 'Seite 1:\nText von f5a\n\nSeite 2:\nText von f5b';
  split.setChat(async () => JSON.stringify({ kind: 'separate', documents: [{ pages: '1', what: 'Baumarkt' }, { pages: '2', what: 'Werkstatt' }] }));
  const real = linkDetect.attach; let n = 0; linkDetect.attach = async (...a) => { if ((n += 1) === 2) throw new Error('Verknüpfen kaputt'); return real(...a); }; // the second part breaks
  let out; try { out = await (await send(body('m6', { file: { name: 'stapel.pdf', mime: 'application/pdf', base64: file.toString('base64') }, source_ref: stackRef, payment_id: 5 }))).json(); } finally { linkDetect.attach = real; }
  assert.equal(out.duplicate, false);
  const parts = () => (documents.list({}, { email: ME, role: 'admin' }).items).filter((d) => d.mail_url.endsWith('msgm6'));
  const rows = require('../lib/db').getDb().prepare("SELECT * FROM documents WHERE mail_id = 'msgm6' ORDER BY id").all();
  assert.equal(rows.length, 2); for (const r of rows) { assert.equal(r.channel, 'mail'); assert.equal(r.finance_sent, 1); assert.equal(r.mail_part, stackRef); }
  assert.deepEqual(rows.map((r) => r.status).sort(), ['error', 'filed']); void parts;
  await cleanup.run(ME); await json('/api/watch/run', { method: 'POST' }); await cleanup.run(ME); // retries and „catch up“
  const after = require('../lib/db').getDb().prepare("SELECT * FROM documents WHERE mail_id = 'msgm6'").all();
  assert.equal(after.length, 2); assert.ok(after.every((r) => r.status !== 'error' && r.finance_sent === 1 && r.channel === 'mail' && r.mail_part === stackRef));
  assert.equal(seen.finance.length, 0, 'no hand-over for any part');
  assert.equal((await (await send(body('m6', { file: { name: 'stapel.pdf', mime: 'application/pdf', base64: file.toString('base64') }, source_ref: stackRef }))).json()).duplicate, true); // the parts carry the attachment
});

test('Einzeldatei: wirft das Verknüpfen, bleibt die Zeile „gesendet“, nichts geht an die Finanzen', async () => {
  const real = linkDetect.attach; linkDetect.attach = async () => { throw new Error('Verknüpfen kaputt'); };
  let out; try { out = await (await send(body('m7'))).json(); } finally { linkDetect.attach = real; }
  assert.equal(seen.finance.length, 0);
  const row = await doc(out.number); assert.equal(row.status, 'error'); assert.equal(row.channel, 'mail'); assert.equal(row.finance_sent, 1); assert.equal(row.mail_id, 'msgm7');
  await cleanup.run(ME); await cleanup.run(ME);
  const fin = await doc(out.number); assert.notEqual(fin.status, 'error', fin.problem); assert.equal(seen.finance.length, 0);
});

test('Laufender Durchgang: die Übergabe wird angenommen und erst danach verarbeitet', async () => {
  drive.e2 = { name: 'langsam.pdf', parent: 'INBOX00001' }; fx.ANSWERS.e2 = { category: 'sonstiges_main', doc_type: 'correspondence', subject: 'Langsam', sender: 'Absender Beispiel', date: '2026-12-07' };
  fx.ANSWERS.m9 = { ...fx.ANSWERS.m1, invoice_no: 'R-m9', subject: 'Während des Laufs' };
  fx.chatDelay = 150;
  const run = json('/api/watch/run', { method: 'POST' });
  await new Promise((r) => setTimeout(r, 30));
  const busy = await send(body('m9')); assert.equal(busy.status, 201); const { number } = await busy.json();
  await run; await queue.settled(ME); fx.chatDelay = 0; assert.equal(drive.e2.parent !== 'INBOX00001', true);
  await cleanup.run(ME); assert.equal((await doc(number)).status, 'filed'); assert.equal(seen.finance.length, 0);
});

test('Upload-Antwort verloren: die Datei liegt im Mail-Ordner, die Wiederholung ordnet sie zu, kein zweiter Upload, keine Finanzen', async () => {
  const n = uploads(); const b = body('orph');
  fx.loseAnswer = true; assert.equal((await send(b)).status, 500);
  assert.equal(uploads(), n + 1); const ph = (await json('/api/documents?status=error')).items.find((d) => d.file_name === 'orph.pdf'); assert.ok(ph, 'the placeholder stays and shows');
  const row = await doc(ph.number); assert.equal(row.drive_url, ''); assert.equal(row.preview_url, ''); assert.ok(!JSON.stringify(row).includes('drive.google.com'), 'no link with „pending:“ or a file that is not known'); assert.equal(row.channel, 'mail'); assert.equal(row.finance_sent, 1);
  assert.ok(Object.values(drive).some((f) => f.parent === mailFolder() && f.name === `${key('orph')}_orph.pdf`), 'the file did arrive');
  const again = await send(b); assert.equal(again.status, 201); const out = await again.json();
  assert.equal(out.duplicate, false); assert.equal(out.number, ph.number); assert.equal(uploads(), n + 1, 'no second upload');
  assert.equal((await doc(ph.number)).status, 'filed'); assert.equal(seen.finance.length, 0);
  assert.equal((await (await send(b)).json()).duplicate, true); // with a file it is a duplicate now
});

test('Upload nie angekommen: der Platzhalter bleibt, die Wiederholung lädt neu hoch', async () => {
  fx.ANSWERS.up1 = { ...fx.ANSWERS.m1, invoice_no: 'R-up1', subject: 'Nie angekommen' };
  const n = uploads(); const b = body('up1');
  fx.failOnce = 'google_drive_upload_file'; assert.equal((await send(b)).status, 500);
  const ph = (await json('/api/documents?status=error')).items.find((d) => d.file_name === 'up1.pdf'); assert.ok(ph); assert.match((await doc(ph.number)).problem, /Noch nicht hochgeladen/);
  const out = await (await send(b)).json(); assert.equal(out.duplicate, false); assert.equal(out.number, ph.number); assert.equal(uploads(), n + 2);
  assert.equal((await doc(ph.number)).status, 'filed'); assert.equal(seen.finance.length, 0);
});

test('Der Ordnerlauf fasst den Mail-Ordner nicht an', async () => {
  drive.stray1 = { name: 'lose-mail.pdf', parent: mailFolder(), pdf: Buffer.from('%PDF-1.4 stray1') };
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {}); assert.equal(drive.stray1.parent, mailFolder()); assert.equal(seen.finance.length, 0);
});

test('Aufräumschritt: Datei mit Platzhalter wird zugeordnet, Datei ohne Platzhalter wird Mail-Dokument ohne Finanzen, alter Platzhalter geht zu „Zu prüfen“', async () => {
  const db = require('../lib/db').getDb();
  fx.ANSWERS.stray1 = { ...fx.ANSWERS.m1, invoice_no: 'R-s1', subject: 'Altfall' }; fx.ANSWERS.pre1 = { ...fx.ANSWERS.m1, invoice_no: 'R-p1', subject: 'Mit Platzhalter' };
  const mail = { id: 'msgpre1', part: ref('pre1'), url: 'https://mail.google.com/mail/#all/msgpre1', subject: 'Betreff', from: 'Muster Heizung GmbH' };
  const ph = documents.create({ drive_id: `pending:${ref('pre1')}`, file_name: 'pre1.pdf', status: 'error', problem: 'Noch nicht hochgeladen', source_ref: ref('pre1'), content_hash: 'h', ...require('../lib/mail-fields').base(mail) }, ME);
  drive.pre1 = { name: `${key('pre1')}_pre1.pdf`, parent: mailFolder(), pdf: Buffer.from('%PDF-1.4 pre1') };
  const old = documents.create({ drive_id: 'pending:gmail:msgold:0123456789abcdef', file_name: 'alt.pdf', status: 'error', problem: 'Noch nicht hochgeladen', source_ref: 'gmail:msgold:0123456789abcdef', ...require('../lib/mail-fields').base({ id: 'msgold', part: 'gmail:msgold:0123456789abcdef' }) }, ME);
  db.prepare('UPDATE documents SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 3600_000).toISOString(), old.id);
  await cleanup.run(ME);
  const a = await doc(ph.number); assert.equal(a.drive_id, 'pre1'); assert.equal(a.status, 'filed'); assert.equal(a.mail_id, 'msgpre1'); assert.equal(a.finance_sent, 1);
  const s = (await json('/api/documents?q=Altfall')).items[0]; const sd = await doc(s.number); assert.equal(sd.channel, 'mail'); assert.equal(sd.finance_sent, 1); assert.equal(sd.mail_id, 'orphan:stray1'); assert.equal(sd.status, 'filed');
  const o = await doc(old.number); assert.equal(o.status, 'review'); assert.equal(o.problem, 'Anhang aus Mail nicht angekommen'); assert.ok(o.hints.includes('Anhang aus Mail nicht angekommen'));
  assert.equal(seen.finance.length, 0, 'no hand-over');
  const before = calls.length; await cleanup.run(ME); assert.ok(calls.length - before <= 2, 'quiet when there is nothing to do');
});

test('Lesefehler: das Dokument bleibt als Fehlerzeile im Kanal E-Mail, der Ordnerdurchgang holt es nach', async () => {
  fx.ANSWERS.m5 = { ...fx.ANSWERS.m1, invoice_no: 'R-93', subject: 'Reparatur' }; fx.chatFail.add('m5');
  const out = await (await send(body('m5'))).json();
  assert.equal(out.duplicate, false);
  const row = await doc(out.number); assert.equal(row.status, 'error'); assert.equal(row.channel, 'mail'); assert.equal(row.mail_subject, 'Rechnung Heizungswartung'); assert.equal(row.finance_sent, 1);
  assert.equal((await (await send(body('m5'))).json()).duplicate, true); // Zottel's retry makes nothing new
  fx.chatFail.delete('m5'); const r = await cleanup.run(ME);
  assert.equal(r.filed, 1); assert.equal((await doc(out.number)).status, 'filed'); assert.equal(seen.finance.length, 0);
});

test('Gleicher Inhalt in zwei Mails: auch während der erste Platzhalter noch wartet gibt es nur ein Dokument, mit Hinweis', async () => {
  const first = documents.create({ drive_id: `pending:${ref('dup1')}`, file_name: 'dup1.pdf', status: 'error', problem: 'Noch nicht hochgeladen', source_ref: ref('dup1'), content_hash: 'x', ...require('../lib/mail-fields').base({ id: 'msgdup1', part: ref('dup1'), subject: 'Erste' }) }, ME);
  const n = uploads(); const out = await (await send(body('dup1', { source_ref: `gmail:msgzweite:${key('dup1')}`, mail: { subject: 'Zweite Mail' } }))).json();
  assert.deepEqual([out.number, out.duplicate], [first.number, true]); assert.equal(uploads(), n);
  assert.deepEqual((await doc(first.number)).hints, ['Gleicher Anhang auch in Mail Zweite Mail']);
});

test('Aufräumschritt: höchstens 5 Dateien je Lauf, der Rest beim nächsten', async () => {
  for (let i = 1; i <= 7; i += 1) { drive[`many${i}`] = { name: `lose${i}.pdf`, parent: mailFolder(), pdf: Buffer.from(`%PDF-1.4 many${i}`) }; fx.ANSWERS[`many${i}`] = { ...fx.ANSWERS.m1, invoice_no: `R-many${i}`, subject: `Viele ${i}` }; }
  const open = () => Object.keys(drive).filter((k) => k.startsWith('many') && drive[k].parent === mailFolder()).length;
  await cleanup.run(ME); assert.equal(open(), 2); await cleanup.run(ME); assert.equal(open(), 0);
  assert.equal(seen.finance.length, 0);
});

test('Mail-Ordner von Hand gelöscht: der gemerkte Ordner wird verworfen und neu angelegt', async () => {
  const old = mailFolder(); fx.gone.add(old); delete drive[old];
  const out = await (await send(body('gone1', { mail: { subject: 'x' } }))).json(); assert.equal(out.duplicate, false);
  assert.notEqual(mailFolder(), undefined); assert.notEqual(mailFolder(), old); assert.equal(seen.finance.length, 0);
});

test('Ordnerlauf: Datei im Eingang mit Schlüssel-Präfix und Platzhalter ist ein Mail-Anhang, nie Finanzen', async () => {
  fx.ANSWERS.k4 = { ...fx.ANSWERS.m1, invoice_no: 'R-k4', subject: 'Im Eingang gelandet' };
  const ph = documents.create({ drive_id: `pending:${ref('k4')}`, file_name: 'k4.pdf', status: 'error', problem: 'Noch nicht hochgeladen', source_ref: ref('k4'), ...require('../lib/mail-fields').base({ id: 'msgk4', part: ref('k4') }) }, ME);
  drive.k4file = { name: `${key('k4')}_k4.pdf`, parent: 'INBOX00001', pdf: Buffer.from('%PDF-1.4 k4') };
  const r = await json('/api/watch/run', { method: 'POST' }); assert.equal(r.filed, 1);
  const d = await doc(ph.number); assert.equal(d.status, 'filed'); assert.equal(d.channel, 'mail'); assert.equal(d.finance_sent, 1); assert.equal(d.drive_id, 'k4file'); assert.equal(seen.finance.length, 0);
});

test('other apps look documents and buildings up: only admins, only with the app key', async () => {
  const get = async (url, headers) => { const r = await fetch(`${fx.t.base}/api/external/documents${url}`, { headers }); return { http: r.status, ...(await r.json()) }; };
  const head = { 'x-act-as-secret': SECRET, 'x-act-as-email': ME, 'x-act-as-role': 'admin' };
  const found = await get('?q=', head);
  assert.equal(found.total, found.items.length);
  assert.ok(Array.isArray((await get('/buildings', head)).items));
  for (const url of ['?q=x', '/buildings']) {
    assert.equal((await get(url, {})).http, 401);
    assert.equal((await get(url, { ...head, 'x-act-as-role': 'user' })).http, 403);
  }
});
