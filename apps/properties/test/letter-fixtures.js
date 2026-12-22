'use strict';
/** Stand-ins for BH Kontakte, DMS and BH Versand, and a tenancy with everything a letter needs. Invented data only. */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { tmpDir } = require('./helpers');

const dir = tmpDir();
process.env.DATA_DIR = dir;
fs.writeFileSync(path.join(dir, 'secret'), 'k'.repeat(40));
process.env.BH_ACT_AS_FILE = path.join(dir, 'secret');

const { PDFDocument, StandardFonts, PDFName, PDFString } = require('pdf-lib');

const contacts = {
  C000001: { number: 'C000001', name: 'Erika Mustermann', last_name: 'Mustermann', salutation: 'Frau', email: 'erika@beispiel.de', street: 'Musterstraße 3a', zip: '10115', city: 'Berlin', country: '' },
  C000002: { number: 'C000002', name: 'Łukasz Şimşek', last_name: 'Şimşek', salutation: '', email: '', street: '', zip: '', city: '', country: '' },
  C000009: { number: 'C000009', name: 'Max Vermieter', last_name: 'Vermieter', salutation: '', email: 'max@beispiel.de', street: 'Beispielweg 7', zip: '14057', city: 'Berlin', country: '' },
};
const documents = {};
const shipments = [];
const state = { dmsDown: false, posts: 0, patches: 0, other: [] };

/** A PDF whose pages carry their own words; all pages share one resource dictionary, as many scans and printers do. */
async function sharedPdf(words, { annotate = null } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWAiHwAAAABJRU5ErkJggg==', 'base64');
  for (const word of words) doc.addPage([595, 842]).drawText(word, { x: 50, y: 700, size: 14, font });
  const image = await doc.embedPng(png);
  const last = doc.getPage(words.length - 1);
  last.drawImage(image, { x: 10, y: 10, width: 5, height: 5 });
  // one dictionary for all pages: every page lists the fonts and images of every other page
  const { context } = doc;
  const all = context.obj({});
  for (const kind of ['Font', 'XObject']) {
    const merged = context.obj({});
    for (const page of doc.getPages()) { const d = page.node.Resources().lookup(PDFName.of(kind)); if (d) for (const [k, v] of d.entries()) merged.set(k, v); }
    all.set(PDFName.of(kind), merged);
  }
  const shared = context.register(all);
  for (const page of doc.getPages()) page.node.set(PDFName.of('Resources'), shared);
  if (annotate !== null) {
    const note = context.register(context.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: [0, 0, 100, 20], Contents: PDFString.of('Notiz') }));
    doc.getPage(annotate).node.set(PDFName.of('Annots'), context.obj([note]));
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

const read = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => r(b ? JSON.parse(b) : null)); });
const detail = (s) => ({ ...s, attachments: s.files.map((f) => ({ name: f.name, sha256: crypto.createHash('sha256').update(Buffer.from(f.base64, 'base64')).digest('hex') })) });

async function handle(req, res) {
  const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const url = req.url.replace('/api/external', '');
  let m;
  if ((m = /^\/contacts\/(C\d{6})$/.exec(url))) return contacts[m[1]] ? send(200, contacts[m[1]]) : send(404, { error: 'Kontakt fehlt' });
  if (url === '/letters/document') { const body = await read(req); state.letters = [...(state.letters || []), body]; return state.dispatchDown ? send(503, { error: 'nicht da' }) : send(200, { number: 'VS-0077' }); }
  if ((m = /^\/documents\/(D\d{6})\/file$/.exec(url))) {
    if (state.dmsDown || !documents[m[1]]) return send(404, { error: 'Dokument nicht gefunden' });
    return send(200, { number: m[1], name: `${m[1]}.pdf`, base64: documents[m[1]].toString('base64') });
  }
  const body = await read(req);
  if (url === '/shipments' && req.method === 'POST') {
    const known = shipments.find((s) => s.external_key === body.external_key);
    if (known) return send(200, { ...detail(known), duplicate: true });
    state.posts += 1;
    const s = { ...body, number: `VS-${String(shipments.length + 1).padStart(4, '0')}`, version: 1, status: 'Zu prüfen', files: body.attachments };
    shipments.push(s);
    return send(201, detail(s));
  }
  if ((m = /^\/shipments\/(VS-\d+)\/discard$/.exec(url)) && req.method === 'POST') {
    const s = shipments.find((x) => x.number === m[1]);
    if (!s) return send(404, { error: 'Sendung nicht gefunden' });
    if (s.sent) return send(409, { error: 'Schon (vielleicht) versendet, nicht mehr verwerfbar.' });
    Object.assign(s, { status: 'Verworfen', version: s.version + 1 });
    return send(200, detail(s));
  }
  if ((m = /^\/shipments\/(VS-\d+)$/.exec(url))) {
    const s = shipments.find((x) => x.number === m[1]);
    if (!s) return send(404, { error: 'Sendung nicht gefunden' });
    if (req.method === 'PATCH') {
      if (body.version !== s.version) return send(409, { error: 'geändert' });
      state.patches += 1;
      const { attachments, version, ...rest } = body;
      Object.assign(s, rest, { files: attachments || s.files, version: s.version + 1 });
    }
    return send(200, detail(s));
  }
  state.other.push(`${req.method} ${url}`);
  return send(404, { error: 'unbekannt' });
}

async function startOthers() {
  const server = http.createServer((q, r) => handle(q, r).catch((e) => { r.writeHead(500); r.end(JSON.stringify({ error: e.message })); }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const app of ['CONTACTS', 'DMS', 'DISPATCH', 'CASES', 'FINANCE']) process.env[`BH_${app}_URL`] = base;
  return { close: () => new Promise((r) => server.close(r)) };
}

const hasPdftotext = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/** Text of a PDF as a reader sees it. */
function textOf(bytes, layout = true) {
  const file = path.join(dir, `t-${crypto.randomBytes(6).toString('hex')}.pdf`);
  fs.writeFileSync(file, bytes);
  return execFileSync('pdftotext', [layout ? '-layout' : '-raw', file, '-'], { encoding: 'utf8' });
}

let account = null;
/** What a letter needs beside the statement: an owner with address, a rent account for the flat and the tenants as contacts. */
function equip(records, me, { unit, agreement }) {
  const make = (object, body) => records.create(object, body, me).number;
  account ||= make('bank_account', { valid_from: '2015-01-01', holder: 'Max Vermieter', label: 'Mietkonto', iban: 'DE02120300000000202051', kind: 'current' });
  make('property_role', { unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Max Vermieter', share_pct: 100 });
  make('account_assignment', { bank_account: account, unit, purpose: 'rent' });
  for (const party of records.list('agreement_party', { agreement }).items) {
    contacts[party.contact_ref] ||= { number: party.contact_ref, name: party.contact_label, last_name: 'Beispiel', salutation: '', email: 'mieter@beispiel.de', street: '', zip: '', city: '', country: '' };
  }
}

module.exports = { dir, contacts, documents, shipments, state, sharedPdf, startOthers, textOf, hasPdftotext, equip };
