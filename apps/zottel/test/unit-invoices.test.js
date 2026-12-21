'use strict';
/** Invoices to pay (21.12.2026): inbox + Drive folder → finance app, each once, only 07–22 Berlin, folder checked. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { startApp, tmpDir } = require('./helpers');
// Own database: the test instance of run-all.sh shares DATA_DIR and would run due users with its own minute timer.
process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const invoices = require('../lib/invoices');
const { getDb } = require('../lib/db');
const { folderIdOf } = require('../routes/invoices');

const ME = 'erika@beispiel.de';
const dir = tmpDir(); const secretFile = path.join(dir, 'act-as'); fs.writeFileSync(secretFile, 's'.repeat(40));
process.env.BH_ACT_AS_FILE = secretFile;

// A stand-in for the finance app: remembers what it got, answers like Zahlungen.
const got = []; let may = true;
const finance = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null; got.push({ url: req.url, headers: req.headers, body });
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!may) return send(403, { error: 'Kein Zugang zu den Finanzen' });
    if (req.url.endsWith('/may')) return send(200, { may: true });
    if (/Newsletter/.test(body.text || '')) return send(200, { skipped: 'not_invoice' });
    return send(201, { id: got.length, duplicate: false });
  });
});
test.before(() => new Promise((r) => finance.listen(0, '127.0.0.1', () => { process.env.BH_FINANCE_URL = `http://127.0.0.1:${finance.address().port}/finance`; r(); })));
test.after(() => finance.close());

const calls = [];
const HEIC = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/rechnung.heic')).toString('base64'); // invented invoice, iPhone format
let JPG = '';
function drive(files) {
  gateway.setRpc(async (_e, method, p) => {
    if (method === 'tools/list') return { tools: [] };
    calls.push([p.name, p.arguments]);
    const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
    switch (p.name) {
      case 'google_gmail_search': return text('2 Nachricht(en) gefunden:\n\nID: m1 | Von: Stadtwerke <info@beispiel.de> | Betreff: Ihre Rechnung | Mon, 21 Dec 2026 | Thread: m1\n   snippet\nID: m2 | Von: Shop <news@beispiel.de> | Betreff: Newsletter | Mon | Thread: m2');
      case 'google_gmail_get': return text(p.arguments.messageId === 'm2' ? 'Newsletter' : 'Rechnung 61,00 EUR');
      case 'google_gmail_attachmentText': return text('## rechnung.pdf (PDF-Text)\nBetrag 61,00');
      case 'google_drive_list_folder': return text({ folderId: 'folder-1', files });
      case 'google_drive_pdfBytes': if (p.arguments.fileId === 'doc-1') throw new Error('weder PDF noch Foto'); return text(p.arguments.fileId === 'heic-1' ? { filename: 'IMG_1.HEIC', mimeType: 'image/heic', base64: HEIC } : p.arguments.fileId === 'img-1' ? { filename: 'Foto.jpg', mimeType: 'image/jpeg', base64: JPG } : { filename: 'rechnung.pdf', mimeType: 'application/pdf', base64: Buffer.from('%PDF').toString('base64') });
      case 'google_drive_upload_file': return text({ id: `up-${p.arguments.fileName}` });
      case 'google_drive_create_folder': return text({ id: `new-${p.arguments.name}` });
      case 'google_drive_get_file_metadata': return text(p.arguments.fileId === 'notafolder123' ? { mimeType: 'application/pdf' } : { mimeType: 'application/vnd.google-apps.folder', name: 'Rechnungen' });
      default: return text('ok');
    }
  });
}

test('folder links: the id from a Drive link or the bare id, nothing else', () => {
  assert.equal(folderIdOf('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjK?usp=sharing'), '1AbCdEfGhIjK');
  assert.equal(folderIdOf('1AbCdEfGhIjK'), '1AbCdEfGhIjK');
  assert.equal(folderIdOf('Rechnungen bitte'), null);
  assert.deepEqual(invoices.mailsOf('x\nID: a1 | Von: A | Betreff: B | d | Thread: a1').map((m) => m.subject), ['B']);
});

test('a run: mails as reference + text, Drive PDFs with the file and moved, photos as PDF, each only once', async () => {
  JPG = (await require('sharp')({ create: { width: 40, height: 60, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()).toString('base64');
  drive([{ id: 'pdf-1', name: 'Rechnung.pdf', mimeType: 'application/pdf' }, { id: 'img-1', name: 'Foto.jpg', mimeType: 'image/jpeg' }, { id: 'heic-1', name: 'IMG_1.HEIC', mimeType: 'image/heic' }, { id: 'doc-1', name: 'Angebot.docx', mimeType: 'application/msword' }, { id: 'sub', name: 'Verarbeitet', mimeType: 'application/vnd.google-apps.folder' }]);
  invoices.save(ME, { active: true, role: 'admin', folderId: 'folder-1', folderName: 'Rechnungen' });
  const r = await invoices.run(ME);
  assert.deepEqual(r, { created: 4, not_invoice: 1, unreadable: 1 });
  const img = got.find((g) => g.body?.source_ref === 'img-1').body.file;
  assert.deepEqual([img.mime, img.name, Buffer.from(img.base64, 'base64').subarray(0, 5).toString()], ['application/pdf', 'Foto.pdf', '%PDF-'], 'a photo goes on as PDF');
  assert.ok(calls.some(([n, a]) => n === 'google_drive_pdfBytes' && a.images === true));
  const mail = got.find((g) => g.body?.source_ref === 'm1');
  assert.equal(mail.headers['x-act-as-email'], ME); assert.equal(mail.headers['x-act-as-role'], 'admin'); assert.equal(mail.headers['x-act-as-secret'], 's'.repeat(40));
  assert.match(mail.body.text, /Rechnung 61,00 EUR[\s\S]*rechnung\.pdf/); assert.equal(mail.body.file, undefined, 'no file travels for a mail');
  const file = got.find((g) => g.body?.source_ref === 'pdf-1'); assert.equal(file.body.file.mime, 'application/pdf');
  assert.deepEqual(calls.find(([n]) => n === 'google_drive_move_file')[1], { fileId: 'pdf-1', newParentId: 'new-Verarbeitet', oldParentId: 'folder-1' });
  const ups = calls.filter(([n]) => n === 'google_drive_upload_file').map(([, a]) => [a.fileName, a.parentId, Buffer.from(a.content, 'base64').subarray(0, 5).toString()]);
  assert.deepEqual(ups, [['Foto.pdf', 'new-Verarbeitet', '%PDF-'], ['IMG_1.pdf', 'new-Verarbeitet', '%PDF-']], 'photos, iPhone HEIC too, become PDFs in "Verarbeitet"');
  assert.ok(calls.some(([n, a]) => n === 'google_drive_move_file' && a.fileId === 'heic-1' && a.newParentId === 'new-Originalfotos'), 'the photo itself is kept aside');
  assert.ok(calls.some(([n, a]) => n === 'google_drive_create_folder' && a.name === 'Originalfotos' && a.parentId === 'new-Verarbeitet'));
  assert.ok(!calls.some(([n, a]) => n === 'google_drive_move_file' && a.fileId === 'doc-1'), 'an unreadable file stays where it is');
  assert.ok(!calls.some(([n]) => /gmail_(modify|trash|delete|send|label)/.test(n)), 'mails are never changed');
  const before = got.length; calls.length = 0;
  assert.deepEqual(await invoices.run(ME), {}, 'nothing twice'); assert.equal(got.length, before);
});

test('timing: only 07–22 Berlin, every 30 minutes, only who switched it on', async () => {
  getDb().prepare('UPDATE invoice_watch SET last_run = NULL').run();
  assert.equal(await invoices.tick(new Date('2026-12-21T05:30:00Z')), 0, '06:30 Berlin is too early');
  assert.equal(await invoices.tick(new Date('2026-12-21T21:10:00Z')), 0, '22:10 Berlin is too late');
  assert.equal(await invoices.tick(new Date('2026-12-21T08:00:00Z')), 1);
  getDb().prepare('UPDATE invoice_watch SET last_run = ?').run('2026-12-21T07:50:00.000Z');
  assert.equal(await invoices.tick(new Date('2026-12-21T08:00:00Z')), 0, 'ran 10 minutes ago');
});

test('page API: switching on asks finance, a folder must be a folder, run only when on', async () => {
  const t = await startApp(); const o = { as: 'max@beispiel.de', role: 'user', headers: { origin: '' } };
  try {
    o.headers.origin = t.base;
    may = false;
    const no = await t.call('/api/invoices', { ...o, method: 'PUT', body: { active: true } }); assert.equal(no.status, 403); assert.match((await no.json()).error, /keinen Zugang/);
    may = true;
    assert.equal((await t.call('/api/invoices/run', { ...o, method: 'POST' })).status, 409);
    const on = await (await t.call('/api/invoices', { ...o, method: 'PUT', body: { active: true } })).json(); assert.equal(on.active, true);
    assert.equal((await t.call('/api/invoices', { ...o, method: 'PUT', body: { folder: 'https://drive.google.com/drive/folders/notafolder123' } })).status, 400);
    const set = await (await t.call('/api/invoices', { ...o, method: 'PUT', body: { folder: 'https://drive.google.com/drive/folders/folder12345' } })).json();
    assert.deepEqual([set.folderId, set.folderName], ['folder12345', 'Rechnungen']);
    assert.equal((await t.call('/api/invoices', { ...o, method: 'PUT', body: { active: false }, headers: { origin: 'https://boese.beispiel.de' } })).status, 403);
    assert.equal((await t.call('/api/invoices')).status, 401);
  } finally { await t.close(); }
});
