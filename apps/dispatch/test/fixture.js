'use strict';
/**
 * Fake services for the tests: the MCP gateway (Gmail, LetterXpress, Drive) and the other apps (DMS, contacts, cases) as a small
 * local server. Nothing real is ever called. Data made up. require() before anything of lib/.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { tmpDir, startApp } = require('./helpers');

const SECRET = 'testschluessel-'.padEnd(48, 'x');
process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, SECRET);
const { PDFDocument } = require('pdf-lib');

const ME = 'admin@beispiel.de';
const gateway = require('../lib/gateway');

const entry = (name, id, type) => `1 Datei(en):\n\n• ${name}\n  id: ${id}\n  application/vnd.google-apps.${type} — 2026-12-22T10:00:00.000Z`;
const CARD = { number: 'C000001', name: 'Erika Mustermann', salutation: 'Frau', last_name: 'Mustermann', email: 'erika@beispiel.de', street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt', country: 'Deutschland' };
const OTHER = { ...CARD, number: 'C000002', name: 'Max Muster', salutation: 'Herr', last_name: 'Muster', email: '', street: 'Beispielweg 1' };

const fx = { docs: [], trashed: [], calls: [], balance: 100, price: { none: 0.96, einwurf: 3.31, einschreiben: 4.81 }, read: 'Erika Mustermann\nMusterstraße 3a\n12345 Musterstadt', fail: {}, hold: null, gmailFound: false, jobs: [], job: null, dms: [], caseCalls: [], dmsDown: false };

/** fx.fail[tool] = Error | () => Error: that tool fails; fx.hold = { tool, promise }: that tool waits. */
gateway.setRpc(async (email, method, { name, arguments: a }) => {
  fx.calls.push([name, a, email]);
  if (name === 'google_gmail_send') fx.lastToken = /bhv[0-9a-f]{10}/.exec(a.attachments[0].filename)?.[0] || '';
  if (fx.hold?.tool === name) await fx.hold.promise;
  const f = fx.fail[name];
  if (f) { const e = typeof f === 'function' ? f(a) : f; if (e) { if (e.toolText) return { isError: true, content: [{ text: e.toolText }] }; throw e; } }
  const out = (v) => ({ content: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] });
  const n = fx.calls.length;
  if (name === 'google_gmail_send') return out(`E-Mail gesendet. ID: m${n}, Thread: t${n}`);
  if (name === 'google_gmail_get') { // the mark of a found mail: fx.hitToken ('' = none), else the one of the last mail sent
    const token = fx.hitToken ?? fx.lastToken;
    return out(`ID: ${a.messageId}\nBetreff: x\n\n\nAnhänge (1):\n- NKA${token ? ` (${token})` : ''}.pdf (application/pdf, 9 Bytes) attachmentId: a1`);
  }
  if (name === 'google_gmail_search') return out(fx.gmailFound ? '1 Nachricht(en) gefunden:\n\nID: m99-' + fx.lastToken + ' | Von: x' : 'Keine Nachrichten gefunden.');
  if (name === 'letterxpress_balance') return out({ balance: fx.balance, currency: 'EUR' });
  if (name === 'letterxpress_price') return out({ price: fx.price[a.registered], currency: 'EUR', pages: a.pages });
  if (name === 'letterxpress_check_letter') return out({ address: fx.read, pages: 1, price: 0.96, ...(fx.windowProblem && a.registered !== 'none' ? { problem: fx.windowProblem } : {}) });
  if (name === 'letterxpress_send_letter') return out({ sent: true, id: 700 + n, status: fx.sendStatus || 'queue', letters: [{ price: fx.price[a.registered], tracking: null }] });
  if (name === 'letterxpress_jobs') return out(fx.jobs);
  if (name === 'letterxpress_job') return out(fx.job);
  if (name === 'letterxpress_cancel_job') return out(`Brief ${a.id} storniert.`);
  if (name === 'google_drive_pdfBytes') return out({ filename: 'Aus Drive.pdf', size: fx.driveBytes.length, base64: fx.driveBytes.toString('base64') });
  // Drive with the template folder; fx.docs = the Docs made from the blank letter
  if (name === 'google_drive_search') return out(/03_Vorlagen/.test(a.query) ? entry('03_Vorlagen', 'folder-1', 'folder') : /Brief Blanko/.test(a.query) ? (fx.noTemplate ? '0 Datei(en):' : entry('Brief Blanko', 'blank-1', 'document')) : entry('Erstellte Dokumente', 'folder-2', 'folder'));
  if (name === 'google_docs_fillTemplate') { const id = `doc-${String(n).padStart(20, '0')}`; fx.docs.push({ id, ...a }); return out({ id, link: `https://docs.google.com/document/d/${id}/edit` }); }
  if (name === 'google_drive_trash_file') { fx.trashed.push(a.fileId); return out('ok'); }
  throw new Error(`unknown tool ${name}`);
});

/** DMS, contacts and cases in one: the DMS answers a known key with the document it has. */
const other = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    if (fx.dmsHold && req.url.endsWith('/documents/filed')) await fx.dmsHold;
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null; const url = req.url.replace('/api/external', '');
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.headers['x-act-as-secret'] !== SECRET) return send(401, { error: 'Schlüssel' });
    if (url === '/documents/filed') {
      if (fx.dmsDown) return send(503, { error: 'DMS nicht erreichbar' });
      const known = fx.dms.find((d) => d.key === body.key);
      if (known) return send(200, { number: known.number, duplicate: true });
      const doc = { ...body, number: `D${String(fx.dms.length + 1).padStart(6, '0')}` }; fx.dms.push(doc);
      return send(201, { number: doc.number, duplicate: false });
    }
    if (url === '/documents/D000042') return send(200, { number: 'D000042', drive_id: 'drive-42' });
    if (url === '/contacts/C000001') return send(200, CARD);
    if (url === '/contacts/C000002') return send(200, OTHER);
    if (url === '/contacts') return send(200, { items: [CARD, OTHER] });
    if (url.startsWith('/contacts/match')) return send(200, { contact: /Erika/.test(decodeURIComponent(url)) ? { number: 'C000001', name: 'Erika Mustermann', phone: '+49 30 123', email: 'erika@beispiel.de', street: fx.contactStreet || 'Musterstr. 3A', zip: '12345', city: 'Musterstadt' } : null });
    if (url === '/case-types') return send(200, { types: [{ key: 'utility_statement', statuses: [{ key: 'approval' }, { key: 'approved', after: ['approval'] }, { key: 'sent', after: ['approved', 'payment_open'] }, { key: 'payment_open', after: ['sent'] }], fields: [{ key: 'send_method' }, { key: 'sent_on' }] }] });
    if (url.startsWith('/cases?')) return send(200, { items: [{ number: 'V000001', title: 'NKA Musterstraße', status_label: 'Freigegeben' }] });
    if (url === '/units') return send(200, { items: [{ unit_key: 'W1', label: 'Musterstraße 3a, WE 1, WE 1' }] });
    if (url.startsWith('/cases/V000001')) {
      fx.caseCalls.push([req.method, url, body]);
      if (req.method === 'PATCH' && fx.caseAt) {
        // as BH Vorgänge does: no step left out, no change on an old version
        const wanted = { approved: ['approval'], sent: ['approved'] }[body.status];
        if (body.version !== fx.caseAt.version || !wanted.includes(fx.caseAt.status)) return send(409, { error: '„Versendet“ geht nur nach „Freigegeben“' });
        fx.caseAt = { status: body.status, version: body.version + 1 };
      }
      return send(200, { number: 'V000001', title: 'NKA Musterstraße', type: 'utility_statement', status: fx.caseAt?.status || 'approved', status_label: 'Freigegeben', version: fx.caseAt?.version || 3 });
    }
    return send(404, { error: 'gibt es nicht' });
  });
});

async function pdf(pages = 1, mark = '') {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]).drawText(`Abrechnung ${mark}`, { x: 60, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}

async function setup() {
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${other.address().port}`;
  Object.assign(process.env, { BH_DMS_URL: url, BH_CONTACTS_URL: url, BH_CASES_URL: url, BH_FINANCE_URL: url });
  process.env.BH_PROPERTIES_URL ||= url; // never the app running on this machine; rent-notice.test brings its own
  fx.driveBytes = await pdf(1, 'drive');
  fx.t = await startApp();
}
async function teardown() { await fx.t.close(); other.close(); }
/** Time passes: the attempt of a delivery was this many minutes ago. */
function age(id, minutes) {
  const at = new Date(Date.now() - minutes * 60_000).toISOString();
  require('../lib/db').getDb().prepare('UPDATE deliveries SET created_at = ?, started_at = ? WHERE id = ?').run(at, at, id);
}
/** Forget the letters of earlier tests, so their postage does not weigh on the balance. */
function forgetRecent() { require('../lib/db').getDb().prepare("UPDATE deliveries SET balance_before = NULL").run(); }

/** A request as the signed-in admin in the browser; → { status, data }. */
async function web(url, method = 'GET', body, headers = {}) {
  const res = await fx.t.call(url, { as: ME, role: 'admin', method, body, headers: { origin: fx.t.base, ...headers } });
  return { status: res.status, data: await res.json().catch(() => null) };
}
/** A request with the app key, as a tool or another app. */
async function app(url, method = 'GET', body) {
  const res = await fx.t.call(`/api/external${url}`, { method, body, headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': ME, 'x-act-as-role': 'admin' } });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const PERSON = { name: 'Erika Mustermann', email: 'erika@beispiel.de', street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt' };
let seq = 0;
/** A new shipment with one PDF, through the API. */
async function make(over = {}) {
  seq += 1;
  const r = await web('/api/shipments', 'POST', { title: `Nebenkostenabrechnung 2025 Nr. ${seq}`, kind: 'Nebenkostenabrechnung', body: 'Guten Tag, anbei die Abrechnung.', amount_cents: 12000, recipients: [PERSON], attachments: [{ name: 'NKA.pdf', base64: (await pdf(1, seq)).toString('base64') }], ...over });
  if (r.status !== 201) throw new Error(JSON.stringify(r));
  return r.data;
}
const review = async (s, reviewed = true) => (await web(`/api/shipments/${s.number}/review`, 'POST', { version: s.version, reviewed })).data;
const ready = async (over) => review(await make(over));
const item = (s) => ({ number: s.number, version: s.version });
/** Send and wait for the background work. */
async function run(list, channels) {
  const r = await web('/api/send', 'POST', { items: list.map(item), ...(channels ? { channels } : {}) });
  await require('../lib/send').settled();
  return r;
}
const get = async (s) => (await web(`/api/shipments/${s.number}`)).data;
const sent = (tool) => fx.calls.filter(([n]) => n === tool);
function reset() { Object.assign(fx, { docs: [], trashed: [], noTemplate: false, calls: [], balance: 100, read: 'Erika Mustermann\nMusterstraße 3a\n12345 Musterstadt', fail: {}, hold: null, gmailFound: false, jobs: [], job: null, dmsDown: false, caseCalls: [], sendStatus: '', dmsHold: null, hitToken: undefined }); forgetRecent(); }

module.exports = { fx, ME, SECRET, PERSON, pdf, setup, teardown, web, app, make, ready, review, item, run, get, sent, reset, age, forgetRecent };
