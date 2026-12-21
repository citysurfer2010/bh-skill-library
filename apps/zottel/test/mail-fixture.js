'use strict';
/** Test doubles for the way of mails into the DMS: Gmail behind the gateway, the DMS, the finance app, the model. Invented data. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { tmpDir } = require('./helpers');
process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const llm = require('../lib/llm');
const invoices = require('../lib/invoices');
const documents = require('../lib/mail-documents');
const store = require('../lib/mail-doc-store');
const { getDb } = require('../lib/db');

const ME = 'erika@beispiel.de';
const secret = path.join(tmpDir(), 'act-as'); fs.writeFileSync(secret, 's'.repeat(40)); process.env.BH_ACT_AS_FILE = secret;

const world = { mails: new Map(), calls: [], asked: [], posts: [], gets: [], docs: {}, payments: [], orders: new Map(), dms: 'ok', finance: 'ok', answer: () => '{"attachments":[]}', fail: new Set(), gone: new Set() };
llm.chat = async ({ messages, model }) => { world.asked.push({ model, system: messages[0].content, user: JSON.parse(messages[1].content) }); return world.answer(world.asked.at(-1).user); };

const pdf = (name, content = name) => ({ name, mime: 'application/pdf', bytes: Buffer.from(`%PDF-1.4 ${content}`) });
function mail(id, { from = 'Muster Verwaltung <post@beispiel.de>', subject = `Schreiben ${id}`, attachments = [pdf(`${id}.pdf`)], labels = [], ...rest } = {}) {
  world.mails.set(id, { id, from, subject, attachments, labels: new Set(labels), body: 'Guten Tag, anbei die Unterlagen.', ...rest });
  return id;
}

let round = 0;
function hits(query) {
  const all = [...world.mails.values()];
  if (query === documents.ORDERED) return all.filter((m) => m.labels.has('DMS/Ablegen'));
  if (query === invoices.QUERY) return all.filter((m) => m.invoiceHit);
  const open = all.filter((m) => (m.attachments.length || m.announced || m.inline) && !m.old && ![...m.labels].some((l) => l.startsWith('DMS/')));
  if (query.includes('in:spam {')) return open.filter((m) => m.spam && query.includes(`from:${/<(.*)>/.exec(m.from)?.[1] || m.from}`));
  return open.filter((m) => !m.spam && !!m.sent === query.includes('from:me to:me'));
}

gateway.setRpc(async (_email, method, p) => {
  if (method === 'tools/list') return { tools: [] };
  const a = p.arguments; world.calls.push([p.name, a]);
  if (world.fail.has(p.name)) throw new Error('Gmail antwortet nicht');
  if (world.gone.has(a.messageId)) throw new Error(`gmail.get Fehler 404: Requested entity was not found.`);
  const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
  const m = world.mails.get(a.messageId);
  if (p.name === 'google_gmail_search') {
    if (world.failQuery && a.query.includes(world.failQuery)) throw new Error('Suche kaputt');
    const all = hits(a.query); const from = Number(a.pageToken || 0); const page = all.slice(from, from + a.maxResults);
    const lines = page.map((x) => `ID: ${x.id} | Von: ${x.from} | Betreff: ${x.subject || '?'} | Mon, 21 Dec 2026 | Thread: ${x.id}\n   Nächste Seite: 999`);
    return text(`${page.length} Nachricht(en) gefunden:\n\n${lines.join('\n')}${from + a.maxResults < all.length ? `\nNächste Seite: ${from + a.maxResults}` : ''}`);
  }
  if (p.name === 'google_gmail_get') {
    round += 1; // Gmail names the attachments anew on every read
    const list = m.attachments.map((x, i) => `- ${x.name} (${x.mime}, ${x.size ?? Math.max(x.bytes.length, 50_000)} Bytes) attachmentId: r${round}-${i}`).join('\n');
    return text(`ID: ${m.id}\nVon: ${m.from}\nAn: ${ME}\nBetreff: ${m.subject || '(kein Betreff)'}\nDatum: Mon\nSnippet: x\n\n${m.body}${m.attachments.length || m.announced ? `\n\nAnhänge (${m.announced ?? m.attachments.length}):\n${list}` : ''}`);
  }
  if (p.name === 'google_gmail_attachmentText') return text(`## ${a.filename}\n(PDF-Text)\nInhalt von ${a.filename}`);
  if (p.name === 'google_gmail_downloadAttachment') return text({ base64: m.attachments[Number(a.attachmentId.split('-')[1])].bytes.toString('base64') });
  if (p.name === 'google_gmail_messagePdf') return text({ filename: `${m.subject || 'E-Mail'}.pdf`, mimeType: 'application/pdf', size: 20, base64: Buffer.from(`%PDF-1.4 export ${round += 1}`).toString('base64') });
  if (p.name === 'google_gmail_setLabels') {
    for (const l of a.remove) m?.labels.delete(l);
    if (m) for (const l of a.add) m.labels.add(l);
    return text({ added: a.add, removed: a.remove });
  }
  return text('ok');
});

const listen = (handler) => new Promise((done) => { const s = http.createServer((req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => handler(req, res, raw ? JSON.parse(raw) : null)); }); s.listen(0, '127.0.0.1', () => done(s)); });
const json = (res, status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

function dms(req, res, body) {
  if (req.method === 'GET') { const id = req.url.split('/').pop(); world.gets.push({ id, headers: req.headers }); return json(res, world.dms === 'down' ? 500 : 200, { documents: world.docs[id] || [] }); }
  world.posts.push({ headers: req.headers, body });
  if (world.dms === 'down') return json(res, 500, { error: 'DMS kaputt' });
  if (world.dms === 'no_inbox') return json(res, 409, { error: 'Kein Eingangsordner eingerichtet (DMS, Einstellungen)' });
  if (world.dms === 'busy') return json(res, 409, { error: 'Es läuft schon ein Durchgang' });
  if (world.dms === 'duplicate') return json(res, 200, { number: 'D000001', status: world.dupStatus || 'filed', duplicate: true });
  if (world.dms === 'refuse') return json(res, 415, { error: 'Der Inhalt passt nicht zum Dateityp' });
  const id = body.source_ref.split(':')[1];
  (world.docs[id] ||= []).push({ number: `D${world.posts.length}`, status: 'working', part: body.source_ref, title: body.file.name, payable: false });
  return json(res, 201, { number: `D${world.posts.length}`, status: 'working', duplicate: false });
}
function finance(req, res, body) {
  world.payments.push(body);
  if (world.finance === 'down') return json(res, 500, { error: 'Finanzen kaputt' });
  if (world.finance !== 'ok') return json(res, 200, { skipped: world.finance });
  const known = world.orders.get(body.source_ref);
  if (known) return json(res, 200, { id: known, duplicate: true });
  world.orders.set(body.source_ref, world.orders.size + 1);
  return json(res, 201, { id: world.orders.size, duplicate: false });
}

async function setup(test) {
  let servers = [];
  test.before(async () => {
    servers = [await listen(dms), await listen(finance)];
    process.env.BH_DMS_URL = `http://127.0.0.1:${servers[0].address().port}`; process.env.BH_FINANCE_URL = `http://127.0.0.1:${servers[1].address().port}`;
  });
  test.after(() => servers.forEach((s) => s.close()));
  test.beforeEach(() => {
    invoices.save(ME, { active: true, role: 'admin' });
    for (const t of ['mail_docs', 'invoice_seen']) getDb().exec(`DELETE FROM ${t}`);
    getDb().exec('UPDATE invoice_watch SET docs_ok = NULL, always_from = NULL');
    world.mails.clear(); world.fail.clear(); world.gone.clear(); world.orders.clear(); world.docs = {};
    Object.assign(world, { dms: 'ok', failQuery: null, dupStatus: null, finance: 'ok', answer: () => '{"attachments":[]}' });
    for (const k of ['calls', 'asked', 'posts', 'gets', 'payments']) world[k].length = 0;
  });
}

let clock = Date.parse('2026-12-21T09:00:00Z');
/** One pass, so much later than the one before. search = false: the follow-up of open mails. */
async function pass(search = true, minutes = 40) { clock += minutes * 60_000; await documents.run(ME, { search, at: new Date(clock) }); }
const follow = (minutes) => pass(false, minutes);
/** The DMS is done with a mail. */
const settle = (id, status = 'filed', extra = {}) => { for (const d of world.docs[id] || []) Object.assign(d, { status, ...extra }); };
const labels = (id) => [...world.mails.get(id).labels].sort();
const row = (id) => store.get(ME, id);

module.exports = { ME, world, mail, pdf, setup, pass, follow, settle, labels, row, documents, invoices, store, getDb };
