'use strict';
/** Invoice mails → DMS (21.12.2026): attachments go on once per mail, after finance, trouble at the DMS never touches finance. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { tmpDir } = require('./helpers');
process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const invoices = require('../lib/invoices');
const { getDb } = require('../lib/db');
const mailDms = require('../lib/mail-dms');

const ME = 'erika@beispiel.de';
const secretFile = path.join(tmpDir(), 'act-as'); fs.writeFileSync(secretFile, 's'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;

const listen = (handler) => new Promise((r) => { const s = http.createServer((req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => handler(req, res, raw ? JSON.parse(raw) : null)); }); s.listen(0, '127.0.0.1', () => r(s)); });
const json = (res, status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const financeGot = []; const dmsGot = []; let dmsMode = 'ok'; let finance; let dms;
test.before(async () => {
  finance = await listen((req, res, body) => { financeGot.push(body); json(res, 201, { id: 100 + financeGot.length, duplicate: false }); });
  dms = await listen((req, res, body) => {
    dmsGot.push({ headers: req.headers, body });
    if (dmsMode === 'down') return json(res, 500, { error: 'DMS kaputt' });
    if (dmsMode === 'no_inbox') return json(res, 409, { error: 'Kein Eingangsordner eingerichtet (DMS, Einstellungen)' });
    return json(res, dmsMode === 'duplicate' ? 200 : 201, { number: 'D000001', status: 'filed', duplicate: dmsMode === 'duplicate' });
  });
  process.env.BH_FINANCE_URL = `http://127.0.0.1:${finance.address().port}`; process.env.BH_DMS_URL = `http://127.0.0.1:${dms.address().port}`;
});
test.after(() => { finance.close(); dms.close(); });

let mails = []; const calls = [];
let idPrefix = '';
const list = () => `- rechnung.pdf (application/pdf, 2048 Bytes) attachmentId: ${idPrefix}AT1\n- Foto (1).png (image/png, 4096 Bytes) attachmentId: ${idPrefix}AT2\n- Angebot.docx (application/vnd.openxmlformats-officedocument.wordprocessingml.document, 900 Bytes) attachmentId: AT3\n- zu-gross.pdf (application/pdf, 99999999 Bytes) attachmentId: AT4`;
gateway.setRpc(async (_e, method, p) => {
  if (method === 'tools/list') return { tools: [] };
  calls.push([p.name, p.arguments]);
  const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
  switch (p.name) {
    case 'google_gmail_search': return text(`${mails.length} Nachricht(en) gefunden:\n\n${mails.map((m) => `ID: ${m} | Von: Muster Heizung GmbH <rechnung@beispiel.de> | Betreff: Rechnung ${m} | Mon | Thread: ${m}`).join('\n')}`);
    case 'google_gmail_get': return text(`ID: ${p.arguments.messageId}\nVon: x\n\nRechnung 61,00 EUR\n\nAnhänge (4):\n${list()}`);
    case 'google_gmail_attachmentText': return text(p.arguments.messageId === 'news' ? 'Newsletter' : '## rechnung.pdf\nBetrag 61,00');
    case 'google_gmail_downloadAttachment': return text({ bytes: 5, base64: Buffer.from(`%PDF-1.4 ${p.arguments.attachmentId.replace(/^NEW-/, '')}`).toString('base64') });
    default: return text('ok');
  }
});

async function run(ids) {
  mails = ids; invoices.save(ME, { active: true, role: 'admin' }); // no folder
  return invoices.run(ME);
}

test('attachmentsOf: only PDF and photos up to 20 MB, at most six', () => {
  assert.deepEqual(mailDms.attachmentsOf(`Anhänge (4):\n${list()}`).map((a) => [a.name, a.mime, a.id]), [['rechnung.pdf', 'application/pdf', 'AT1'], ['Foto (1).png', 'image/png', 'AT2']]);
  assert.deepEqual(mailDms.attachmentsOf('- scan (application/octet-stream, 10 Bytes) attachmentId: X1\n- scan.pdf (application/octet-stream, 10 Bytes) attachmentId: X2').map((a) => a.id), ['X2'], 'the file ending decides when the type is vague');
  assert.deepEqual(mailDms.attachmentsOf('Diese Mail hat keine Anhänge.'), []);
});

const refOf = (id, content) => mailDms.refOf(id, Buffer.from(`%PDF-1.4 ${content}`));
const gets = (id) => calls.filter(([n, a]) => n === 'google_gmail_get' && a.messageId === id).length;

test('an invoice mail: finance first, then every attachment to the DMS with payment and mail, text of the first read reused', async () => {
  const r = await run(['m1']);
  assert.deepEqual(r, { created: 1, dms: 2 });
  assert.equal(financeGot.length, 1); assert.equal(dmsGot.length, 2); assert.equal(gets('m1'), 1, 'the mail is read once');
  const [pdf, png] = dmsGot.map((g) => g.body);
  assert.equal(pdf.source_ref, refOf('m1', 'AT1')); assert.equal(png.source_ref, refOf('m1', 'AT2')); assert.match(pdf.source_ref, /^gmail:m1:[0-9a-f]{16}$/); assert.equal(require('crypto').createHash('sha256').update(Buffer.from(pdf.file.base64, 'base64')).digest('hex').slice(0, 16), pdf.source_ref.slice(-16), 'the key is the content');
  assert.deepEqual(pdf.file, { name: 'rechnung.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4 AT1').toString('base64') });
  assert.equal(pdf.payment_id, 101); assert.equal(pdf.finance_handled, undefined);
  assert.deepEqual(pdf.mail, { subject: 'Rechnung m1', from: 'Muster Heizung GmbH <rechnung@beispiel.de>', url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(ME)}#all/m1` });
  assert.equal(dmsGot[0].headers['x-act-as-secret'], 's'.repeat(40)); assert.equal(dmsGot[0].headers['x-act-as-email'], ME); assert.equal(dmsGot[0].headers['x-act-as-role'], 'admin');
  assert.ok(!calls.some(([n]) => /gmail_(modify|trash|delete|send|label)/.test(n)), 'mails are never changed');
  const before = dmsGot.length; assert.deepEqual(await run(['m1']), {}, 'once per attachment'); assert.equal(dmsGot.length, before);
});

test('DMS down: finance is not disturbed; each attachment is tried at most 3 times, one marker each', async () => {
  dmsMode = 'down'; const fin = financeGot.length; const sent = dmsGot.length;
  assert.deepEqual(await run(['m2']), { created: 1, dms_error: 2 }, 'both attachments failed, the finance answer stands');
  assert.equal(financeGot.length, fin + 1);
  assert.deepEqual(await run(['m2']), { dms_error: 2 }); assert.deepEqual(await run(['m2']), { dms_error: 2 });
  assert.deepEqual(await run(['m2']), {}, 'given up after 3 tries'); assert.equal(financeGot.length, fin + 1, 'finance only once'); assert.equal(dmsGot.length, sent + 6);
});

test('one attachment failing does not block the other (marker per attachment)', async () => {
  dmsMode = 'down'; const n = dmsGot.length; let first = true;
  dms.removeAllListeners('request'); dms.on('request', (req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { const body = JSON.parse(raw); dmsGot.push({ body }); if (first) { first = false; return json(res, 500, { error: 'kurz kaputt' }); } return json(res, 201, { number: 'D000002', status: 'filed', duplicate: false }); }); });
  assert.deepEqual(await run(['m3']), { created: 1, dms: 1, dms_error: 1 });
  assert.deepEqual(await run(['m3']), { dms: 1 }, 'only the failed one again'); assert.equal(dmsGot.length, n + 3);
  assert.deepEqual(await run(['m3']), {});
});

test('DMS says the same file is there already; no inbox folder or a run in progress (409) is no failure: nothing is marked, tried again later', async () => {
  dms.removeAllListeners('request'); dms.on('request', (req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { dmsGot.push({ headers: req.headers, body: JSON.parse(raw) }); if (dmsMode === 'no_inbox') return json(res, 409, { error: 'Kein Eingangsordner eingerichtet (DMS, Einstellungen)' }); return json(res, 200, { number: 'D000001', status: 'filed', duplicate: true }); }); });
  dmsMode = 'duplicate'; assert.deepEqual(await run(['m4']), { created: 1, dms_duplicate: 2 });
  dmsMode = 'no_inbox'; const n = dmsGot.length;
  assert.deepEqual(await run(['m5']), { created: 1, dms_error: 1 }); assert.equal(dmsGot.length, n + 1, 'one try, the other file is spared');
  assert.deepEqual(await run(['m5']), {}, 'looked at again only after a day: no download, no call'); assert.equal(dmsGot.length, n + 1);
  getDb().prepare("UPDATE invoice_seen SET at = '2026-01-01T00:00:00.000Z' WHERE source = 'dms-wait'").run();
  assert.deepEqual(await run(['m5']), { dms_error: 1 }, 'a day later once more'); assert.equal(dmsGot.length, n + 2);
  getDb().prepare("UPDATE invoice_seen SET at = '2026-01-01T00:00:00.000Z' WHERE source = 'dms-wait'").run();
  dmsMode = 'duplicate'; assert.deepEqual(await run(['m5']), { dms_duplicate: 2 }, 'when the folder is set up it is handed over');
});

test('the key stays the same when Gmail names the same file with a new attachment id', async () => {
  dmsMode = 'duplicate'; assert.deepEqual(await run(['k1']), { created: 1, dms_duplicate: 2 }); const n = dmsGot.length;
  getDb().prepare("DELETE FROM invoice_seen WHERE source = 'dms' AND ref = 'k1'").run(); // as if the mail had to be looked at again
  idPrefix = 'NEW-'; try { assert.deepEqual(await run(['k1']), {}, 'same content, same key: nothing sent again'); } finally { idPrefix = ''; }
  assert.equal(dmsGot.length, n);
});

test('per run at most 10 files or 120 s: the rest waits for the next run', async () => {
  dmsMode = 'duplicate'; const n = dmsGot.length;
  const ids = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'];
  const r = await run(ids); assert.equal(r.created, 7); assert.equal(r.dms_duplicate, 10); assert.equal(dmsGot.length, n + 10);
  const r2 = await run(ids); assert.equal(r2.dms_duplicate, 4, 'the other four files'); assert.equal(dmsGot.length, n + 14);
  assert.deepEqual(await run(ids), {});
});

test('a mail that is no invoice does not go to the DMS', async () => {
  const n = dmsGot.length;
  finance.removeAllListeners('request'); finance.on('request', (req, res) => { req.resume(); req.on('end', () => json(res, 200, { skipped: 'not_invoice' })); });
  assert.deepEqual(await run(['news']), { not_invoice: 1 }); assert.equal(dmsGot.length, n);
});
