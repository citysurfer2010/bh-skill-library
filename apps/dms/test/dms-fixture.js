'use strict';
/**
 * Fixture of the DMS tests (21.12.2026): a fake Drive, a fake model and fake contacts/finance apps. Data made up.
 * require() sets the environment up; setup() starts the app (before), teardown() stops it (after). fx.t is the running app.
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-'));
process.env.DATA_DIR = dir;
fs.writeFileSync(path.join(dir, 'secret'), 'k'.repeat(40));
process.env.BH_ACT_AS_FILE = path.join(dir, 'secret');
const { startApp } = require('./helpers');
const gateway = require('../lib/gateway');
const extract = require('../lib/extract');

const F = 'application/vnd.google-apps.folder';
const drive = { // id → { name, parent, folder }
  R1: { name: 'Wohnungen', folder: true }, P1: { name: '01 Musterstraße 1 WE 10', parent: 'R1', folder: true }, P2: { name: '02 Beispielweg 2', parent: 'R1', folder: true },
  B1: { name: '07_Buchhaltung', parent: 'P1', folder: true }, O1: { name: '01_Objektunterlagen', parent: 'P1', folder: true },
  O2: { name: '02_Eigentümerversammlungsprotokolle', parent: 'O1', folder: true }, O3: { name: '03_Hausgeldabrechnungen, Wirtschaftspläne', parent: 'O1', folder: true }, RE: { name: '01_Rechnungen', parent: 'B1', folder: true }, Y26: { name: '2026', parent: 'RE', folder: true },
  INBOX00001: { name: 'DMS Eingang', folder: true }, LOOSE00001: { name: 'lose.pdf' }, root: { name: 'Meine Ablage', folder: true },
  f1: { name: 'scan1.pdf', parent: 'INBOX00001' }, f2: { name: 'arzt.pdf', parent: 'INBOX00001' }, f3: { name: 'unklar.pdf', parent: 'INBOX00001' },
};
const places = { 'admin@beispiel.de': [{ id: 'R1', label: 'Wohnungen' }], 'other@beispiel.de': [{ id: 'RX', label: '' }] };
// Stand-in for google_drive_filing_target (the rules themselves are tested in the Google skill): a flat by its words, levels by keyword, year folder.
const KIND_WORDS = { rechnung: [['buchhaltung'], ['rechnung']], etv_protokoll: [['objektunterlagen'], ['eigentümerversammlung']], hausgeld: [['objektunterlagen'], ['hausgeld']], sonstiges: [['sonstiges']], notar: [['notar'], ['kaufvertrag']] };
const plain = (s) => s.toLowerCase().replace(/ß/g, 'ss').replace(/wohnung/g, 'we');
const kids = (id) => Object.entries(drive).filter(([, f]) => f.parent === id && f.folder).map(([fid, f]) => ({ id: fid, name: f.name }));
function fakeTarget(email, { property, kind, year }) {
  const words = plain(property).split(/[^a-z0-9äöü]+/).filter((w) => w.length > 1 || /\d/.test(w));
  const all = (places[email] || []).flatMap((r) => kids(r.id));
  const hits = all.filter((f) => words.length > 1 && words.every((w) => plain(f.name).includes(w)));
  if (!hits.length) return { problem: `Keine Immobilie passt zu „${property}“`, code: 'not_found', available: all.map((f) => f.name) };
  if (hits.length > 1) return { problem: `Mehrere Immobilien passen zu „${property}“`, code: 'unclear', candidates: hits.map((f) => f.name) };
  const trail = [hits[0]];
  for (const level of KIND_WORDS[kind] || KIND_WORDS.sonstiges) { const next = kids(trail.at(-1).id).find((f) => plain(f.name).includes(level[0])); if (!next) break; trail.push(next); }
  const y = year && kids(trail.at(-1).id).find((f) => f.name === year); if (y) trail.push(y);
  return { id: trail.at(-1).id, path: trail.map((f) => f.name).join(' / '), property: { key: hits[0].id, label: hits[0].name } };
}
const calls = []; let seq = 0;
const bytesOf = (id) => drive[id].pdf || Buffer.from(`%PDF-1.4 ${id}`);
const sessions = {};
// google_drive_uploadLarge: parts are collected, fx.breakPart = n loses the answer of the nth part
function fakeLarge(a) {
  if (a.action === 'start') { const id = `S${seq += 1}`; sessions[id] = { ...a, got: Buffer.alloc(0) }; return { session: id }; }
  const s = sessions[a.session];
  if (a.offset === s.got.length) s.got = Buffer.concat([s.got, Buffer.from(a.base64, 'base64')]);
  if (fx.breakPart && --fx.breakPart === 0) throw new Error('Verbindung weg');
  if (s.got.length < a.total) return { done: false, next: s.got.length };
  const id = s.id || (s.id = `U${seq += 1}`); drive[id] = { name: s.fileName, parent: s.parentId, pdf: s.got, mime: s.mimeType, text: fx.textFor[s.fileName] };
  if (fx.loseAnswer) { fx.loseAnswer = false; fx.breakPart = 0; throw Object.assign(new Error('Antwort verloren'), { name: 'TimeoutError' }); }
  return { id, webViewLink: `https://drive.google.com/file/d/${id}/view` };
}
gateway.setRpc(async (email, _m, { name, arguments: a }) => {
  calls.push([name, a]);
  if (Buffer.byteLength(JSON.stringify(a ?? {})) > 16 * 1024 * 1024) throw new Error('413 zu gross'); // as the real gateway
  if (fx.gone.has(a?.folderId) || fx.gone.has(a?.parentId)) throw new Error('404 File not found'); // a folder deleted by hand
  if (fx.failOnce === name) { fx.failOnce = null; throw Object.assign(new Error('Drive hakt'), fx.failWith || {}); } // one call of this tool fails
  if (name === 'google_drive_upload_file' && fx.failAfter !== null) { if (fx.failAfter === 0) { fx.failAfter = null; throw new Error('Drive nicht erreichbar'); } fx.failAfter -= 1; } // breaks off the nth upload once
  const out = (v) => ({ content: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] });
  if (name === 'google_drive_places') { if (a.action === 'set') places[email] = a.roots; return out({ roots: places[email] || [] }); }
  if (name === 'google_drive_filing_target') return out(fakeTarget(email, a));
  if (name === 'google_drive_get_file_metadata' && !drive[a.fileId]) throw new Error('drive_get_file_metadata Fehler 404: File not found');
  if (name === 'google_drive_get_file_metadata') return out({ id: a.fileId, parents: [drive[a.fileId].parent], name: drive[a.fileId]?.name, mimeType: drive[a.fileId]?.folder ? F : 'application/pdf' });
  if (name === 'google_drive_list_folder') return out({ files: Object.entries(drive).filter(([, f]) => f.parent === a.folderId).map(([id, f]) => ({ id, name: f.name, mimeType: f.folder ? F : 'application/pdf', webViewLink: `https://drive.google.com/file/d/${id}/view` })) });
  if (name === 'google_drive_create_folder') { const id = `N${seq += 1}`; drive[id] = { name: a.name, parent: a.parentId, folder: true }; return out({ id }); }
  if (name === 'google_drive_pdfBytes') { const all = bytesOf(a.fileId); const part = a.length ? all.subarray(a.offset, a.offset + a.length) : all; return out({ base64: part.toString('base64'), size: all.length, ...(drive[a.fileId].native ? {} : { offset: a.offset }), md5: drive[a.fileId].md5, mimeType: String(drive[a.fileId].mime).startsWith('image/') ? drive[a.fileId].mime : 'application/pdf' }); }
  if (name === 'google_drive_uploadLarge') return out(fakeLarge(a));
  if (name === 'google_drive_upload_file') { const id = `U${seq += 1}`; drive[id] = { name: a.fileName, parent: a.parentId, pdf: Buffer.from(a.content, 'base64'), mime: a.mimeType, text: fx.textFor[a.fileName] }; if (fx.loseAnswer) { fx.loseAnswer = false; throw Object.assign(new Error('Antwort verloren'), { name: 'TimeoutError' }); } /* the file arrived, the answer did not */ return out({ id, webViewLink: `https://drive.google.com/file/d/${id}/view` }); }
  if (name === 'google_files_text' && fx.textOverride) return out(typeof fx.textOverride === 'function' ? fx.textOverride(a) : fx.textOverride); // a converted photo has bytes the fake cannot read
  if (name === 'google_files_text') { const bytes = a.fileId ? bytesOf(a.fileId) : Buffer.from(a.base64, 'base64'); const f = a.fileId ? drive[a.fileId] : Object.values(drive).find((x) => x.pdf?.equals(bytes)); return out(f?.text || `Text von ${bytes.subarray(9, 200).toString()}`); }
  if (name === 'google_drive_move_file') { drive[a.fileId].parent = a.newParentId; return out('ok'); }
  if (name === 'google_drive_rename_file') { drive[a.fileId].name = a.name; return out('ok'); }
  throw new Error(`unbekannt ${name}`);
});
const ANSWERS = {
  f1: { category: 'immobilien', doc_type: 'invoice', subject: 'Heizungswartung', sender: 'Muster Heizung GmbH', sender_iban: 'DE02 1203 0000 0000 2020 51', date: '2026-11-03', invoice_no: 'R-77', gross: '119,00', tax: '19,00', tax_rate: '19', labor: '80.00', units: ['Musterstraße 1, Wohnung 10'], to_pay: true },
  f2: { category: 'gesundheit', doc_type: 'doctor_invoice', subject: 'Behandlung', sender: 'Praxis Beispiel', date: '2026-12-01', gross: '1.234,56', persons: ['Erika Mustermann'], contract_no: 'KV 4711', to_pay: true },
  f3: { subject: 'Schreiben' },
  g1: { category: 'immobilien', doc_type: 'invoice', subject: 'Schornsteinfeger', sender: 'Schornsteinfeger Muster', date: '2026-10-01', gross: '55', units: ['Musterstraße 1, WE 10'] },
  g2: { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Möbel', sender: 'Möbel Beispiel', date: '2026-09-15', gross: '300' },
  f4: { category: 'immobilien', doc_type: 'meeting_invitation', subject: 'Eigentümerversammlung 2026', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', units: ['Musterstraße 1, Wohnung 10'] },
  f4b: { category: 'immobilien', doc_type: 'hoa_statement', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', period_from: '2025-01-01', period_to: '2025-12-31', gross: '412,50' },
  f4c: { category: 'immobilien', doc_type: 'business_plan', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', period_from: '2027-01-01', period_to: '2027-12-31' },
  f5a: { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Baumarkt', sender: 'Baumarkt Beispiel', date: '2026-12-02', gross: '23,10' },
  f5b: { category: 'fahrzeug', doc_type: 'invoice', subject: 'Werkstatt', sender: 'Werkstatt Muster', date: '2026-12-03', gross: '80' },
};
extract.setChat(async ({ messages }) => {
  const id = /Text von (\w+)/.exec(messages[1].content)[1];
  fx.chatCalls.push(id);
  if (fx.chatDelay) await new Promise((r) => setTimeout(r, fx.chatDelay));
  if (fx.chatFail.has(id)) throw new Error('Modell nicht erreichbar');
  return JSON.stringify(ANSWERS[id]);
});

const seen = { finance: [], contacts: [] }; let other;
const fx = { drive, calls, places, seen, ANSWERS, t: null, A: { as: 'admin@beispiel.de', role: 'admin', headers: { origin: 'http://x' } } };
const A = fx.A; Object.assign(fx, { textFor: {}, gone: new Set(), loseAnswer: false, failWith: null, financeDown: false, failAfter: null, failOnce: null, chatDelay: 0, textOverride: null, chatFail: new Set(), chatCalls: [] });
fx.setup = async () => {
  other = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      assert.equal(req.headers['x-act-as-secret'], 'k'.repeat(40));
      if (fx.financeDown && req.url.startsWith('/api/external/payments')) { res.statusCode = 500; return res.end('{"error":"down"}'); }
      if (req.url.startsWith('/api/external/payments')) { seen.finance.push(JSON.parse(body)); return res.end(JSON.stringify({ id: 42 })); }
      if (req.url.startsWith('/api/external/contracts/match')) return res.end(JSON.stringify({ contract: req.url.includes('KV%204711') ? { number: 'V000003', title: 'Krankenversicherung' } : null }));
      if (req.url.startsWith('/api/external/contracts')) return res.end(JSON.stringify({ items: [{ number: 'V000003', title: 'Krankenversicherung' }] }));
      if (req.url.startsWith('/api/external/units/match')) return res.end(JSON.stringify({ unit: req.url.includes('Musterstra') ? { unit_key: 'U-10', label: 'Musterstraße 1 WE 10' } : null }));
      if (req.url.startsWith('/api/external/units')) return res.end(JSON.stringify({ items: [{ unit_key: 'U-10', label: 'Musterstraße 1 WE 10' }] }));
      if (req.url.startsWith('/api/external/contacts/match')) return res.end(JSON.stringify({ contact: req.url.includes('DE02120300000000202051') ? { number: 'C000007', name: 'Muster Heizung GmbH' } : req.url.includes('Erika') ? { number: 'C000008', name: 'Erika Mustermann' } : null }));
      if (req.method === 'POST' && req.url === '/api/external/contacts') { seen.contacts.push(JSON.parse(body)); return res.end(JSON.stringify({ number: 'C000009' })); }
      if (req.url.startsWith('/api/external/contacts')) return res.end(JSON.stringify({ items: [{ number: 'C000007', name: 'Muster Heizung GmbH' }] }));
      res.statusCode = 404; return res.end('{}');
    });
  });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  process.env.BH_FINANCE_URL = process.env.BH_CONTACTS_URL = `http://127.0.0.1:${other.address().port}`;
  fx.t = await startApp(); A.headers.origin = fx.t.base;
};
fx.teardown = async () => { await fx.t.close(); other.close(); };
fx.json = async (url, o = {}) => { const r = await fx.t.call(url, { ...A, ...o }); const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error), { status: r.status }); return b; };

module.exports = fx;
