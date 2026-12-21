'use strict';
/**
 * DMS (21.12.2026): inbox run with a fake Drive, a fake model and fake contacts/finance apps. Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-'));
process.env.DATA_DIR = dir;
fs.writeFileSync(path.join(dir, 'secret'), 'k'.repeat(40));
process.env.BH_ACT_AS_FILE = path.join(dir, 'secret');
fs.writeFileSync(path.join(dir, 'places.json'), JSON.stringify([{ id: 'R1', label: 'Wohnungen', users: ['admin@beispiel.de'] }, { id: 'RX', users: ['other@beispiel.de'] }]));
process.env.BH_ZOTTEL_PLACES = path.join(dir, 'places.json');
const { startApp } = require('./helpers');
const gateway = require('../lib/gateway');
const extract = require('../lib/extract');
const filing = require('../lib/filing');
const split = require('../lib/split');
const { PDFDocument } = require('pdf-lib');

const F = 'application/vnd.google-apps.folder';
const drive = { // id → { name, parent, folder }
  R1: { name: 'Wohnungen', folder: true }, P1: { name: '01 Musterstraße 1 WE 10', parent: 'R1', folder: true }, P2: { name: '02 Beispielweg 2', parent: 'R1', folder: true },
  B1: { name: '07_Buchhaltung', parent: 'P1', folder: true }, O1: { name: '01_Objektunterlagen', parent: 'P1', folder: true },
  O2: { name: '02_Eigentümerversammlungsprotokolle', parent: 'O1', folder: true }, O3: { name: '03_Hausgeldabrechnungen, Wirtschaftspläne', parent: 'O1', folder: true }, RE: { name: '01_Rechnungen', parent: 'B1', folder: true }, Y26: { name: '2026', parent: 'RE', folder: true },
  INBOX00001: { name: 'DMS Eingang', folder: true }, LOOSE00001: { name: 'lose.pdf' }, root: { name: 'Meine Ablage', folder: true },
  f1: { name: 'scan1.pdf', parent: 'INBOX00001' }, f2: { name: 'arzt.pdf', parent: 'INBOX00001' }, f3: { name: 'unklar.pdf', parent: 'INBOX00001' },
};
const calls = []; let seq = 0;
gateway.setRpc(async (_email, _m, { name, arguments: a }) => {
  calls.push([name, a]);
  const out = (v) => ({ content: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] });
  if (name === 'google_drive_get_file_metadata') return out({ id: a.fileId, name: drive[a.fileId]?.name, mimeType: drive[a.fileId]?.folder ? F : 'application/pdf' });
  if (name === 'google_drive_list_folder') return out({ files: Object.entries(drive).filter(([, f]) => f.parent === a.folderId).map(([id, f]) => ({ id, name: f.name, mimeType: f.folder ? F : 'application/pdf', webViewLink: `https://drive.google.com/file/d/${id}/view` })) });
  if (name === 'google_drive_create_folder') { const id = `N${seq += 1}`; drive[id] = { name: a.name, parent: a.parentId, folder: true }; return out({ id }); }
  if (name === 'google_drive_pdfBytes') return out({ base64: (drive[a.fileId].pdf || Buffer.from(`%PDF-1.4 ${a.fileId}`)).toString('base64'), mimeType: 'application/pdf' });
  if (name === 'google_drive_upload_file') { const id = `U${seq += 1}`; drive[id] = { name: a.fileName, parent: a.parentId, pdf: Buffer.from(a.content, 'base64') }; return out({ id, webViewLink: `https://drive.google.com/file/d/${id}/view` }); }
  if (name === 'google_files_text') { const f = Object.values(drive).find((x) => x.pdf && x.pdf.toString('base64') === a.base64); return out(f?.text || `Text von ${Buffer.from(a.base64, 'base64').toString().slice(9)}`); }
  if (name === 'google_drive_move_file') { drive[a.fileId].parent = a.newParentId; return out('ok'); }
  if (name === 'google_drive_rename_file') { drive[a.fileId].name = a.name; return out('ok'); }
  throw new Error(`unbekannt ${name}`);
});
const ANSWERS = {
  f1: { doc_type: 'Rechnung', category: 'immobilien/rechnung', title: 'Rechnung Heizungswartung', sender: 'Muster Heizung GmbH', sender_iban: 'DE02 1203 0000 0000 2020 51', date: '2026-11-03', invoice_no: 'R-77', gross: '119,00', tax: '19,00', tax_rate: '19', labor: '80.00', property: 'Musterstraße 1, Wohnung 10' },
  f2: { doc_type: 'Rechnung', category: 'gesundheit/g_arzt', title: 'Arztrechnung', sender: 'Praxis Beispiel', date: '2026-12-01', gross: '1.234,56', person: 'Erika Mustermann', contract_no: 'KV 4711' },
  f3: { doc_type: 'Brief', title: 'Schreiben' },
  g1: { doc_type: 'Rechnung', category: 'immobilien/rechnung', title: 'Rechnung Schornsteinfeger', sender: 'Schornsteinfeger Muster', date: '2026-10-01', gross: '55', property: 'Musterstraße 1, WE 10' },
  g2: { doc_type: 'Rechnung', category: 'haushalt/h_rechnung', title: 'Rechnung Möbel', sender: 'Möbel Beispiel', date: '2026-09-15', gross: '300' },
  f4: { doc_type: 'Brief', category: 'immobilien/etv_protokoll', title: 'Einladung Eigentümerversammlung 2026', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', property: 'Musterstraße 1, Wohnung 10' },
  f4b: { doc_type: 'Abrechnung', category: 'immobilien/hausgeld', title: 'Hausgeldabrechnung 2025', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', gross: '412,50' },
  f4c: { doc_type: 'Abrechnung', category: 'immobilien/wirtschaftsplan', title: 'Wirtschaftsplan 2027', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20' },
  f5a: { doc_type: 'Quittung / Beleg', category: 'haushalt/h_rechnung', title: 'Quittung Baumarkt', sender: 'Baumarkt Beispiel', date: '2026-12-02', gross: '23,10' },
  f5b: { doc_type: 'Quittung / Beleg', category: 'fahrzeug/k_rechnung', title: 'Quittung Werkstatt', sender: 'Werkstatt Muster', date: '2026-12-03', gross: '80' },
};
extract.setChat(async ({ messages }) => JSON.stringify(ANSWERS[/Text von (\w+)/.exec(messages[1].content)[1]]));

const seen = { finance: [], contacts: [] }; let other;
let t; const A = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: 'http://x' } };
before(async () => {
  other = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      assert.equal(req.headers['x-act-as-secret'], 'k'.repeat(40));
      if (req.url.startsWith('/api/external/payments')) { seen.finance.push(JSON.parse(body)); return res.end(JSON.stringify({ id: 42 })); }
      if (req.url.startsWith('/api/external/contracts/match')) return res.end(JSON.stringify({ contract: req.url.includes('KV%204711') ? { number: 'V000003', title: 'Krankenversicherung' } : null }));
      if (req.url.startsWith('/api/external/contracts')) return res.end(JSON.stringify({ items: [{ number: 'V000003', title: 'Krankenversicherung' }] }));
      if (req.url.startsWith('/api/external/contacts/match')) return res.end(JSON.stringify({ contact: req.url.includes('DE02120300000000202051') ? { number: 'C000007', name: 'Muster Heizung GmbH' } : null }));
      if (req.method === 'POST' && req.url === '/api/external/contacts') { seen.contacts.push(JSON.parse(body)); return res.end(JSON.stringify({ number: 'C000009' })); }
      if (req.url.startsWith('/api/external/contacts')) return res.end(JSON.stringify({ items: [{ number: 'C000007', name: 'Muster Heizung GmbH' }] }));
      res.statusCode = 404; return res.end('{}');
    });
  });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  process.env.BH_FINANCE_URL = process.env.BH_CONTACTS_URL = `http://127.0.0.1:${other.address().port}`;
  t = await startApp(); A.headers.origin = t.base;
});
after(async () => { await t.close(); other.close(); });
const json = async (url, o = {}) => { const r = await t.call(url, { ...A, ...o }); const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error), { status: r.status }); return b; };

test('Beträge und Antworten des Modells werden geprüft', () => {
  assert.equal(extract.cents('1.234,56'), 123456); assert.equal(extract.cents('1,234.56'), 123456); assert.equal(extract.cents('80'), 8000); assert.equal(extract.cents(''), null);
  const n = extract.normalize(JSON.stringify({ doc_type: 'Quatsch', category: 'gesundheit/v_police', net: '100', tax: '19' }));
  assert.equal(n.fields.doc_type, ''); assert.equal(n.fields.main_cat, 'gesundheit'); assert.equal(n.fields.sub_cat, null); assert.equal(n.fields.gross_cents, 11900);
  assert.ok(n.fields.uncertain.includes('sub_cat'));
  assert.equal(extract.normalize('kein JSON').fields.title, '');
  assert.equal(filing.fileName({ doc_date: '2026-11-03', sender_name: 'A/B GmbH', doc_type: 'Rechnung', invoice_no: 'R-77', property: 'WE 10' }), '261103_A B GmbH_Rechnung R-77_WE 10.pdf');
});

test('Einstellungen: Eingang nur ein Ordner, Immobilien-Wurzeln von Zottel', async () => {
  await assert.rejects(json('/api/watch', { method: 'PUT', body: { inbox: 'LOOSE00001' } }), /kein Ordner/);
  await assert.rejects(json('/api/watch', { method: 'PUT', body: { inbox: 'x' } }), /Ordner-Link/);
  await assert.rejects(json('/api/watch/run', { method: 'POST' }), /Eingangsordner/);
  const w = await json('/api/watch', { method: 'PUT', body: { inbox: 'https://drive.google.com/drive/folders/INBOX00001?usp=sharing', active: true } });
  assert.equal(w.inboxId, 'INBOX00001'); assert.equal(w.inboxName, 'DMS Eingang'); assert.equal(w.active, true);
  assert.deepEqual(w.propertyRoots, [{ id: 'R1', label: 'Wohnungen' }]);
  assert.equal((await t.call('/api/watch', { ...A, method: 'PUT', body: { active: false }, headers: { origin: 'http://evil.example' } })).status, 403);
});

test('Eingang: lesen, Kreditor und Vertrag finden, Rechnung an die Finanzen, umbenennen und ablegen', async () => {
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.deepEqual({ filed: r.filed, review: r.review, error: r.error }, { filed: 2, review: 1, error: undefined });
  const all = await json('/api/documents');
  assert.equal(all.counts.all, 3); assert.equal(all.counts.review, 1); assert.equal(all.counts.main.immobilien, 1);
  const heat = (await json('/api/documents?q=Heizung')).items[0];
  const d = await json(`/api/documents/${heat.number}`);
  assert.match(d.number, /^D\d{6}$/);
  assert.equal(d.creditor, 'C000007'); assert.equal(d.gross_cents, 11900); assert.equal(d.net_cents, 10000); assert.equal(d.labor_cents, 8000); assert.equal(d.payment_id, 42);
  assert.equal(d.status, 'filed'); assert.equal(d.folder_id, 'Y26'); assert.equal(d.folder_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026');
  assert.equal(drive.f1.parent, 'Y26'); assert.equal(drive.f1.name, '261103_Muster Heizung GmbH_Rechnung R-77_Musterstraße 1, Wohnung 10.pdf');
  assert.equal(d.preview_url, 'https://drive.google.com/file/d/f1/preview');
  // health: no property, own archive „DMS Ablage/Gesundheit/2026“, contract by its number
  const doc = (await json('/api/documents?main=gesundheit')).items[0];
  assert.equal(doc.contract, 'V000003'); assert.equal(doc.gross_cents, 123456);
  const path2 = [drive.f2.parent]; while (drive[path2[0]]?.parent) path2.unshift(drive[path2[0]].parent);
  assert.deepEqual(path2.map((id) => drive[id].name), ['Meine Ablage', 'DMS Ablage', 'Gesundheit', '2026']);
  assert.equal(seen.finance.length, 2); assert.equal(seen.finance[0].source_ref, 'f1'); assert.ok(seen.finance[0].file.base64);
});

test('Zu prüfen: unklares Dokument wartet, nach Einordnung ablegen', async () => {
  assert.equal((await json('/api/documents?status=review,error')).items.length, 1);
  const [u] = (await json('/api/documents?status=review')).items;
  assert.equal(u.problem, 'Kategorie fehlt'); assert.equal(drive[drive.f3.parent].name, 'Zu prüfen');
  assert.ok(u.uncertain.includes('main_cat'));
  await assert.rejects(json(`/api/documents/${u.number}`, { method: 'PATCH', body: { main_cat: 'steuern', sub_cat: 'g_arzt' } }), /passt nicht/);
  await assert.rejects(json(`/api/documents/${u.number}`, { method: 'PATCH', body: { creditor: 'X1' } }), /Kontaktnummer/);
  const next = await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { sub_cat: 'b_bescheid', gross_cents: 500, status: 'filed' } });
  assert.equal(next.main_cat, 'behoerden'); assert.equal(next.status, 'review'); assert.ok(!next.uncertain.includes('sub_cat'));
  const filed = await json(`/api/documents/${u.number}/file`, { method: 'POST' });
  assert.equal(filed.status, 'filed'); assert.equal(filed.folder_path, 'DMS Ablage / Behörden / 2026');
  // a property document without a matching property waits again
  const again = await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { sub_cat: 'rechnung', property: 'Nirgendwo 9' } });
  assert.equal((await json(`/api/documents/${again.number}/file`, { method: 'POST' })).problem, 'Keine Immobilie passt zu „Nirgendwo 9“');
  // the sender as a new creditor in the contacts app
  await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { sender_name: 'Stadt Musterstadt' } });
  assert.equal((await json(`/api/documents/${u.number}/creditor`, { method: 'POST' })).creditor, 'C000009');
  assert.deepEqual(seen.contacts[0], { type: 'company', name: 'Stadt Musterstadt', iban: '', roles: ['creditor'] });
});

test('Mehrere Dokumente in einer Datei: Paket bleibt ganz mit Auszügen, Stapel wird geteilt', async () => {
  const pdf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage([200, 200]); return Buffer.from(await d.save()); };
  drive.f4 = { name: 'etv.pdf', parent: 'INBOX00001', pdf: await pdf(4), text: 'Seite 1:\nText von f4 Einladung\n\nSeite 2:\nTagesordnung\n\nSeite 3:\nText von f4b Abrechnung\n\nSeite 4:\nText von f4c Plan' };
  drive.f5 = { name: 'stapel.pdf', parent: 'INBOX00001', pdf: await pdf(2), text: 'Seite 1:\nText von f5a\n\nSeite 2:\nText von f5b' };
  split.setChat(async ({ messages }) => (messages[1].content.includes('f4 Einladung')
    ? JSON.stringify({ kind: 'package', what: 'Einladung ETV', extracts: [{ pages: '4', what: 'Wirtschaftsplan' }, { pages: '3', what: 'Hausgeldabrechnung' }] })
    : JSON.stringify({ kind: 'separate', documents: [{ pages: '1', what: 'Baumarkt' }, { pages: '2', what: 'Werkstatt' }] })));
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.package, 1); assert.equal(r.split, 1); assert.equal(r.filed, 5); assert.equal(r.error, undefined);
  // the package: the whole invitation in the owners' meeting folder, both statements in the Hausgeld folder, all on WE 10
  const etv = (await json('/api/documents?q=Einladung')).items[0];
  const whole = await json(`/api/documents/${etv.number}`);
  assert.equal(drive.f4.parent, 'O2'); assert.equal(whole.property_key, 'P1');
  assert.deepEqual(whole.children.map((c) => [c.title, c.pages, c.sub_label]), [['Hausgeldabrechnung 2025', '3', 'Hausgeldabrechnung'], ['Wirtschaftsplan 2027', '4', 'Wirtschaftsplan']]);
  const plan = await json(`/api/documents/${whole.children[1].number}`); // sorted by page
  assert.equal(plan.parent.number, whole.number); assert.equal(plan.property, '01 Musterstraße 1 WE 10'); // the property folder of the package assert.equal(plan.folder_id, 'O3'); assert.equal(plan.property_key, 'P1');
  assert.match(plan.file_name, /^261120_Muster Hausverwaltung GmbH_Abrechnung_/);
  // the stack: two documents, the original kept aside
  assert.equal(drive[drive.f5.parent].name, 'Originale (aufgeteilt)');
  const shop = (await json('/api/documents?q=Baumarkt')).items[0];
  assert.equal(shop.pages, '1'); assert.equal(shop.parent_id, null); assert.equal(shop.main_cat, 'haushalt');
  // per property: everything of WE 10 together
  const props = (await json('/api/properties')).items;
  assert.deepEqual(props.map((p) => [p.key, p.n]), [['P1', 4]]);
  assert.equal((await json('/api/documents?property=P1')).items.length, 4);
});

test('Aufteilung: Antworten des Modells werden streng geprüft', () => {
  assert.equal(split.ranges('{"kind":"separate","documents":[{"pages":"1"},{"pages":"3"}]}', 3), null); // gap
  assert.equal(split.ranges('{"kind":"separate","documents":[{"pages":"1-2"}]}', 2), null);
  assert.equal(split.ranges('{"kind":"package","extracts":[{"pages":"1-3"}]}', 3), null); // the whole file is no extract
  assert.equal(split.ranges('{"kind":"package","extracts":[{"pages":"2-3"},{"pages":"3"}]}', 3), null); // overlap
  assert.equal(split.ranges('{"kind":"one"}', 3), null); assert.equal(split.ranges('Unsinn', 3), null);
  assert.deepEqual(split.ranges('{"kind":"package","what":"ETV","extracts":[{"pages":"2-3","what":"WP"}]}', 4), { mode: 'package', what: 'ETV', parts: [[2, 3, 'WP']] });
  assert.deepEqual(split.pagesOf('Seite 1:\na\n\nSeite 2:\nb'), [{ page: 1, text: 'a' }, { page: 2, text: 'b' }]);
});

test('Übernahme: erst planen, nichts verschieben, nach Freigabe ablegen', async () => {
  const imports = require('../lib/imports');
  drive.DONE000001 = { name: 'Verarbeitet', folder: true };
  drive.g1 = { name: 'alt1.pdf', parent: 'DONE000001' }; drive.g2 = { name: 'alt2.pdf', parent: 'DONE000001' };
  const finance = seen.finance.length;
  const s = await json('/api/imports/scan', { method: 'POST', body: { folder: 'DONE000001' } });
  assert.equal(s.job.total, 2); assert.equal(s.folder, 'Verarbeitet');
  await imports.wait('admin@beispiel.de');
  const { items, job } = await json('/api/imports');
  assert.equal(job.done, 2); assert.equal(job.failed, 0); assert.equal(items.length, 2);
  assert.equal(drive.g1.parent, 'DONE000001'); assert.equal(drive.g1.name, 'alt1.pdf'); // nothing moved yet
  assert.equal(seen.finance.length, finance); // Zottel handed these invoices already
  const g1 = items.find((d) => d.title === 'Rechnung Schornsteinfeger');
  assert.equal(g1.plan_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026'); assert.match(g1.plan_name, /^261001_Schornsteinfeger Muster_Rechnung/);
  const all = await json('/api/documents');
  assert.ok(!all.items.some((d) => d.channel === 'import')); assert.equal(all.counts.pending, 2);
  // a correction changes the plan
  const g2 = items.find((d) => d.title === 'Rechnung Möbel');
  const fixed = await json(`/api/documents/${g2.number}`, { method: 'PATCH', body: { sub_cat: 'k_rechnung' } });
  assert.equal(fixed.plan_path, 'DMS Ablage / Fahrzeuge / 2026');
  // approve one, skip the other
  await json('/api/imports/apply', { method: 'POST', body: { numbers: [g1.number] } });
  const done = await imports.wait('admin@beispiel.de');
  assert.equal(done.filed, 1);
  assert.notEqual(drive.g1.parent, 'DONE000001'); assert.match(drive.g1.name, /^261001_/);
  assert.equal((await json(`/api/documents/${g1.number}`)).status, 'filed');
  assert.equal((await json('/api/imports/skip', { method: 'POST', body: { numbers: [g2.number] } })).skipped, 1);
  assert.equal(drive.g2.parent, 'DONE000001'); assert.equal((await json('/api/imports')).items.length, 0);
  // a second scan leaves known files alone
  assert.equal((await json('/api/imports/scan', { method: 'POST', body: { folder: 'DONE000001' } })).job.total, 1); // g2 was skipped, so it is offered again
  await imports.wait('admin@beispiel.de');
});

test('Zweiter Lauf: nichts doppelt, Kategorien und Nachschlagen', async () => {
  const before = seen.finance.length;
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {});
  assert.equal(seen.finance.length, before);
  const meta = await json('/api/dms-meta');
  assert.ok(meta.tree.find((m) => m.code === 'immobilien').subs.length > 10); assert.ok(meta.types.includes('Rechnung'));
  assert.equal((await json('/api/lookup/contacts')).items[0].number, 'C000007');
  assert.equal((await json('/api/lookup/contracts')).items[0].number, 'V000003');
  assert.equal((await t.call('/api/documents/D999999', A)).status, 404);
  assert.equal((await t.call('/api/documents', { as: 'u@beispiel.de', role: 'user' })).status, 403);
});

test('Zeitplan: nur 06 bis 23 Uhr Berlin, höchstens alle 10 Minuten', async () => {
  const intake = require('../lib/intake');
  assert.equal(intake.berlinHour(new Date('2026-12-21T05:30:00Z')), 6);
  const n = calls.length;
  await intake.tick(new Date('2026-12-21T02:00:00Z')); assert.equal(calls.length, n);
  await json('/api/watch', { method: 'PUT', body: { active: true } });
  await intake.tick(new Date('2030-01-01T10:00:00Z')); assert.ok(calls.length > n);
});
