'use strict';
/**
 * DMS (21.12.2026): inbox run with a fake Drive, a fake model and fake contacts/finance apps (test/dms-fixture.js). Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const extract = require('../lib/extract');
const filing = require('../lib/filing');

const { drive, seen, calls, json, A } = fx;
before(fx.setup); after(fx.teardown);

test('Beträge und Antworten des Modells werden geprüft', () => {
  assert.equal(extract.cents('1.234,56'), 123456); assert.equal(extract.cents('1,234.56'), 123456); assert.equal(extract.cents('80'), 8000); assert.equal(extract.cents(''), null);
  const n = extract.normalize(JSON.stringify({ doc_type: 'Quatsch', category: 'gesundheit/policy', net: '100', tax: '19', direction: 'sideways', tax_use: 'erfunden' }));
  assert.equal(n.fields.doc_type, ''); assert.equal(n.fields.main_cat, 'gesundheit'); assert.equal(n.fields.gross_cents, 11900); assert.equal(n.fields.direction, 'in');
  assert.deepEqual(n.fields.uncertain.filter((k) => ['doc_type', 'tax_use', 'direction'].includes(k)), ['doc_type', 'tax_use', 'direction']);
  assert.equal(extract.normalize(JSON.stringify({ category: 'versicherung', doc_type: 'policy' })).fields.doc_type, 'policy'); // type of its own category
  assert.equal(extract.normalize(JSON.stringify({ category: 'gesundheit', doc_type: 'policy' })).fields.doc_type, ''); // type of another category
  assert.equal(extract.normalize('kein JSON').fields.subject, '');
  assert.equal(filing.fileName({ doc_date: '2026-11-03', sender_name: 'A/B GmbH', main_cat: 'immobilien', doc_type: 'invoice', invoice_no: 'R-77', links: [{ kind: 'unit', label: 'WE 10' }] }), '261103_A B GmbH_Rechnung R-77_WE 10.pdf');
});

test('Einstellungen: Eingang nur ein Ordner, Immobilien-Wurzeln aus dem Google-Skill (google_drive_places)', async () => {
  await assert.rejects(json('/api/watch', { method: 'PUT', body: { inbox: 'LOOSE00001' } }), /kein Ordner/);
  await assert.rejects(json('/api/watch', { method: 'PUT', body: { inbox: 'x' } }), /Ordner-Link/);
  await assert.rejects(json('/api/watch/run', { method: 'POST' }), /Eingangsordner/);
  const w = await json('/api/watch', { method: 'PUT', body: { inbox: 'https://drive.google.com/drive/folders/INBOX00001?usp=sharing', active: true } });
  assert.equal(w.inboxId, 'INBOX00001'); assert.equal(w.inboxName, 'DMS Eingang'); assert.equal(w.active, true);
  assert.deepEqual(w.propertyRoots, [{ id: 'R1', label: 'Wohnungen' }]);
  fx.drive.ROOT000001 = { name: 'Neue Wurzel', folder: true };
  const set = await json('/api/watch', { method: 'PUT', body: { propertyRoots: ['https://drive.google.com/drive/folders/ROOT000001'] } }); // kept by the skill, not in the DMS database
  assert.deepEqual(set.propertyRoots, [{ id: 'ROOT000001', label: 'Neue Wurzel' }]); assert.deepEqual(fx.places['admin@beispiel.de'], set.propertyRoots);
  fx.places['admin@beispiel.de'] = [{ id: 'R1', label: 'Wohnungen' }];
  // all or nothing: when the skill refuses the roots, the inbox in the same request is not saved either
  fx.failOnce = 'google_drive_places';
  await assert.rejects(json('/api/watch', { method: 'PUT', body: { inbox: 'https://drive.google.com/drive/folders/ROOT000001', propertyRoots: ['ROOT000001'] } }), /Drive hakt/);
  assert.equal((await json('/api/watch')).inboxId, 'INBOX00001');
  assert.ok(!('property_roots' in require('../lib/db').getDb().prepare('SELECT * FROM watch').get()));
  assert.equal((await fx.t.call('/api/watch', { ...A, method: 'PUT', body: { active: false }, headers: { origin: 'http://evil.example' } })).status, 403);
});

test('Eingang: lesen, Kreditor und Vertrag finden, Rechnung an die Finanzen, umbenennen und ablegen', async () => {
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.deepEqual({ filed: r.filed, review: r.review, error: r.error }, { filed: 2, review: 1, error: undefined });
  const all = await json('/api/documents');
  assert.equal(all.counts.all, 3); assert.equal(all.counts.review, 1); assert.equal(all.counts.main.immobilien, 1);
  const heat = (await json('/api/documents?q=Heizung')).items[0];
  const d = await json(`/api/documents/${heat.number}`);
  assert.match(d.number, /^D\d{6}$/);
  assert.equal(d.sender_contact, 'C000007'); assert.equal(d.gross_cents, 11900); assert.equal(d.net_cents, 10000); assert.equal(d.labor_cents, 8000); assert.equal(d.title, 'Heizungswartung');
  assert.deepEqual(d.links, [{ kind: 'unit', ref: 'U-10', label: 'Musterstraße 1 WE 10' }, { kind: 'payment', ref: '42', label: 'Zahlung 42' }]); assert.equal(d.content_hash.length, 64); assert.equal(d.keep_until, '2036-12-31');
  assert.equal(d.status, 'filed'); assert.equal(d.folder_id, 'Y26'); assert.equal(d.folder_path, '01 Musterstraße 1 WE 10 / 07_Buchhaltung / 01_Rechnungen / 2026');
  assert.equal(drive.f1.parent, 'Y26'); assert.equal(drive.f1.name, '261103_Muster Heizung GmbH_Rechnung R-77_Musterstraße 1 WE 10.pdf');
  assert.equal(d.preview_url, 'https://drive.google.com/file/d/f1/preview');
  // health: no property, own archive „DMS Ablage/Gesundheit/2026“, contract by its number
  const doc = (await json('/api/documents?main=gesundheit')).items[0];
  const health = await json(`/api/documents/${doc.number}`);
  assert.deepEqual(health.links.map((l) => [l.kind, l.ref]), [['contact', 'C000008'], ['contract', 'V000003'], ['payment', '42']]); assert.equal(health.gross_cents, 123456);
  assert.equal(health.confidential, true); assert.equal(health.title, 'Behandlung');
  const path2 = [drive.f2.parent]; while (drive[path2[0]]?.parent) path2.unshift(drive[path2[0]].parent);
  assert.deepEqual(path2.map((id) => drive[id].name), ['Meine Ablage', 'DMS Ablage', 'Gesundheit', 'Arztrechnung', '2026']);
  assert.equal(seen.finance.length, 2); assert.equal(seen.finance[0].source_ref, 'f1'); assert.deepEqual(seen.finance.map((p) => p.confidential), [false, true]); // finance gets the flag assert.ok(seen.finance[0].file.base64);
});

test('Gleiche Datei zweimal: kein zweites Dokument, Hinweis am ersten, Kopie nach „Dubletten“', async () => {
  drive.f6 = { name: 'scan1-kopie.pdf', parent: 'INBOX00001', pdf: Buffer.from('%PDF-1.4 f1') }; // the bytes of f1
  const before = (await json('/api/documents')).counts.all;
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.duplicate, 1); assert.equal(r.filed, undefined); assert.equal((await json('/api/documents')).counts.all, before);
  assert.equal(drive[drive.f6.parent].name, 'Dubletten');
  const first = await json(`/api/documents/${(await json('/api/documents?q=Heizung')).items[0].number}`);
  assert.deepEqual(first.hints, ['Gleiche Datei nochmals eingegangen: scan1-kopie.pdf (Drive f6)']);
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {}); // and nothing again
});

test('Zu prüfen: unklares Dokument wartet, nach Einordnung ablegen', async () => {
  assert.equal((await json('/api/documents?status=review,error')).items.length, 1);
  const [u] = (await json('/api/documents?status=review')).items;
  assert.equal(u.problem, 'Kategorie fehlt'); assert.equal(drive[drive.f3.parent].name, 'Zu prüfen');
  assert.ok(u.uncertain.includes('main_cat'));
  await assert.rejects(json(`/api/documents/${u.number}`, { method: 'PATCH', body: { main_cat: 'steuern', doc_type: 'doctor_invoice' } }), /passt nicht/);
  await assert.rejects(json(`/api/documents/${u.number}`, { method: 'PATCH', body: { sender_contact: 'X1' } }), /Kontaktnummer/);
  const next = await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { main_cat: 'familie', doc_type: 'correspondence', gross_cents: 500, status: 'filed' } });
  assert.equal(next.main_cat, 'familie'); assert.equal(next.status, 'review'); assert.ok(!next.uncertain.includes('doc_type')); assert.equal(next.title, 'Schriftverkehr – Schreiben');
  const filed = await json(`/api/documents/${u.number}/file`, { method: 'POST' });
  assert.equal(filed.status, 'filed'); assert.equal(filed.folder_path, 'DMS Ablage / Familie / Schriftverkehr / 2026');
  // a property document without a flat or with a flat the folders do not know waits again
  const again = await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { main_cat: 'immobilien', doc_type: 'invoice' } });
  assert.equal((await json(`/api/documents/${again.number}/file`, { method: 'POST' })).problem, 'Immobilie fehlt');
  await json(`/api/documents/${u.number}/links`, { method: 'POST', body: { kind: 'building', ref: 'X1', label: 'Nirgendwo 9' } });
  assert.equal((await json(`/api/documents/${again.number}/file`, { method: 'POST' })).problem, 'Keine Immobilie passt zu „Nirgendwo 9“');
  await assert.rejects(json(`/api/documents/${u.number}/links`, { method: 'POST', body: { kind: 'contract', ref: 'Vertrag' } }), /Format/);
  await assert.rejects(json(`/api/documents/${u.number}/links`, { method: 'POST', body: { kind: 'unit', ref: '' } }), /ohne Kennung/);
  // the sender as a new creditor in the contacts app
  await json(`/api/documents/${u.number}`, { method: 'PATCH', body: { sender_name: 'Stadt Musterstadt' } });
  assert.equal((await json(`/api/documents/${u.number}/sender-contact`, { method: 'POST' })).sender_contact, 'C000009');
  assert.deepEqual(seen.contacts[0], { type: 'company', name: 'Stadt Musterstadt', iban: '', roles: ['creditor'] });
});


test('Fehler: drei Versuche zählen, dann „Zu prüfen“ ohne weitere Aufrufe; die Zeile bleibt, wird nicht gelöscht', async () => {
  drive.e1 = { name: 'kaputt.pdf', parent: 'INBOX00001' }; fx.ANSWERS.e1 = { category: 'sonstiges_main', doc_type: 'correspondence', subject: 'Brief', sender: 'Absender Beispiel', date: '2026-12-05' };
  fx.chatFail.add('e1');
  for (let i = 1; i <= 3; i += 1) {
    assert.equal((await json('/api/watch/run', { method: 'POST' })).error, 1);
    const row = (await json('/api/documents?status=error')).items.find((d) => d.file_name === 'kaputt.pdf'); assert.equal(row.status, 'error');
    assert.equal((await json(`/api/documents/${row.number}`)).tries, i);
  }
  const loads = () => calls.filter(([n, a]) => n === 'google_drive_pdfBytes' && a.fileId === 'e1').length; const before = loads(); const chats = fx.chatCalls.length;
  const r = await json('/api/watch/run', { method: 'POST' });
  assert.equal(r.review, 1); assert.equal(loads(), before); assert.equal(fx.chatCalls.length, chats); // no more calls
  const row = (await json('/api/documents?status=review')).items.find((d) => d.file_name === 'kaputt.pdf');
  assert.match((await json(`/api/documents/${row.number}`)).problem, /Nach 3 Versuchen nicht lesbar: Modell nicht erreichbar/);
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {}); // and it stays quiet
});

test('Finanzen nicht erreichbar: Übergabe wird nachgeholt, nie doppelt', async () => {
  drive.e3 = { name: 'rechnung-spaeter.pdf', parent: 'INBOX00001' };
  fx.ANSWERS.e3 = { category: 'immobilien', doc_type: 'invoice', subject: 'Winterdienst', sender: 'Dienst Beispiel', date: '2026-12-06', gross: '50', units: ['Musterstraße 1, Wohnung 10'], to_pay: true };
  const handed = seen.finance.length; fx.financeDown = true;
  assert.equal((await json('/api/watch/run', { method: 'POST' })).filed, 1);
  const doc = () => json('/api/documents?q=Winterdienst').then((l) => json(`/api/documents/${l.items[0].number}`));
  assert.equal((await doc()).finance_sent, 0); assert.equal(seen.finance.length, handed);
  fx.financeDown = false; await json('/api/watch/run', { method: 'POST' });
  const d = await doc(); assert.equal(d.finance_sent, 1); assert.equal(seen.finance.length, handed + 1); assert.ok(d.links.some((l) => l.kind === 'payment'));
  await json('/api/watch/run', { method: 'POST' }); assert.equal(seen.finance.length, handed + 1);
});

test('Ein Durchgang je Person: der zweite meldet sofort „läuft schon“', async () => {
  drive.e2 = { name: 'langsam.pdf', parent: 'INBOX00001' }; fx.ANSWERS.e2 = { category: 'sonstiges_main', doc_type: 'correspondence', subject: 'Langsam', sender: 'Absender Beispiel', date: '2026-12-07' };
  fx.chatDelay = 150;
  const first = json('/api/watch/run', { method: 'POST' });
  await new Promise((r) => setTimeout(r, 30));
  await assert.rejects(json('/api/watch/run', { method: 'POST' }), /läuft schon/);
  assert.equal((await first).filed, 1); fx.chatDelay = 0;
  assert.deepEqual(await json('/api/watch/run', { method: 'POST' }), {}); // free again
});

test('Finanzen dauerhaft nicht erreichbar: nach dem letzten Versuch steht ein Hinweis am Dokument', async () => {
  drive.e4 = { name: 'rechnung-nie.pdf', parent: 'INBOX00001' };
  fx.ANSWERS.e4 = { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Reparatur Nie', sender: 'Dienst Beispiel', date: '2026-12-10', gross: '30', to_pay: true };
  fx.financeDown = true; await json('/api/watch/run', { method: 'POST' }); await json('/api/watch/run', { method: 'POST' });
  const d = await json(`/api/documents/${(await json('/api/documents?q=Nie')).items[0].number}`);
  assert.equal(d.finance_sent, 0); assert.equal(d.finance_tries, 3); assert.match(d.hints[0], /^Übergabe an Finanzen fehlgeschlagen: /);
  fx.financeDown = false;
});
