'use strict';
/**
 * Outgoing post of another app (26.12.13): POST /api/external/documents/filed files a finished PDF without a model, never to finance,
 * twice the same call or file makes one document; GET /api/external/documents/<number> names the Drive file. Data made up.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');

before(fx.setup); after(fx.teardown);

const ME = 'admin@beispiel.de';
const call = async (url, { method = 'GET', body, role = 'admin', secret } = {}) => {
  const res = await fetch(`${fx.t.base}/api/external/documents${url}`, { method, body: body ? JSON.stringify(body) : undefined,
    headers: { 'content-type': 'application/json', 'x-act-as-secret': secret ?? fs.readFileSync(process.env.BH_ACT_AS_FILE, 'utf8'), 'x-act-as-email': ME, 'x-act-as-role': role } });
  return { status: res.status, data: await res.json() };
};
const pdf = (mark) => Buffer.from(`%PDF-1.4 filed ${mark}`).toString('base64');
const body = (over = {}) => ({ key: 'dispatch:VS-0001:abcdef', base64: pdf('a'), file_name: 'NKA.pdf', title: 'Nebenkostenabrechnung 2025', doc_date: '2026-12-22', main_cat: 'immobilien', doc_type: 'operating_costs',
  recipient: { contact: 'C000007', name: 'Erika Mustermann' }, unit: { ref: 'w27', label: 'Musterstraße 1, Wohnung 10' }, amount_cents: -12345, summary: 'Ausgehende Post VS-0001', ...over });
const uploads = () => fx.calls.filter(([n]) => n === 'google_drive_upload_file').length;

test('Ablage mit fertigen Angaben: Ausgang, abgelegt, Bezüge, keine KI, nie an die Finanzen; zweimal = ein Dokument', async () => {
  const r = await call('/filed', { method: 'POST', body: body() });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const d = documents.get(r.data.number);
  assert.deepEqual([d.status, d.direction, d.title, d.doc_type, d.gross_cents, d.sender_contact, d.finance_sent, d.channel], ['filed', 'out', 'Nebenkostenabrechnung 2025', 'operating_costs', 12345, 'C000007', 1, 'app']);
  assert.equal(d.file_name, '261222_NKA.pdf');
  assert.deepEqual(d.links.map((l) => l.kind).sort(), ['contact', 'unit']);
  assert.equal(fx.seen?.length || 0, 0, 'no model read it');
  assert.equal(fx.calls.filter(([n]) => n === 'google_gmail_send').length, 0);
  const again = await call('/filed', { method: 'POST', body: body() });
  assert.deepEqual([again.status, again.data.number, again.data.duplicate], [200, r.data.number, true]);
  const sameFile = await call('/filed', { method: 'POST', body: body({ key: 'dispatch:VS-0002:abcdef' }) });
  assert.equal(sameFile.data.number, r.data.number, 'the same file is only linked');
  assert.equal(uploads(), 1);
  const one = await call(`/${r.data.number}`);
  assert.deepEqual([one.status, one.data.drive_id], [200, d.drive_id]);
  assert.equal((await call('/D999999')).status, 404);
});

test('Drive weg: Fehler, Platzhalter bleibt, der nächste Versuch legt genau einmal ab', async () => {
  const b = body({ key: 'dispatch:VS-0003:proof01', base64: pdf('c'), main_cat: 'sonstiges_main', doc_type: '', unit: null });
  fx.failOnce = 'google_drive_upload_file';
  const bad = await call('/filed', { method: 'POST', body: b });
  assert.equal(bad.status, 502);
  const before = uploads();
  const ok = await call('/filed', { method: 'POST', body: b });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(documents.get(ok.data.number).status, 'filed');
  assert.equal(uploads(), before + 1);
});

test('Nur mit App-Schlüssel und admin, nur PDF, Angaben geprüft', async () => {
  assert.equal((await call('/filed', { method: 'POST', body: body(), secret: 'x'.repeat(40) })).status, 401);
  assert.equal((await call('/filed', { method: 'POST', body: body(), role: 'user' })).status, 403);
  assert.equal((await call('/filed', { method: 'POST', body: body({ key: 'k' }) })).status, 400);
  assert.equal((await call('/filed', { method: 'POST', body: body({ base64: Buffer.from('PK').toString('base64') }) })).status, 415);
  assert.equal((await call('/filed', { method: 'POST', body: body({ title: '' }) })).status, 400);
  assert.equal((await call('/filed', { method: 'POST', body: body({ doc_date: 'heute' }) })).status, 400);
});

test('Ausgehende Nebenkostenabrechnung: beim Mieter unter Vermietung, nicht unter Hausgeld; Jahr aus dem Zeitraum', async () => {
  fx.calls.length = 0;
  const r = await call('/filed', { method: 'POST', body: body({ key: 'dispatch:VS-0009:tenant', base64: pdf('t'), period_from: '2025-01-01', period_to: '2025-12-31' }) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const [, asked] = fx.calls.find(([n]) => n === 'google_drive_filing_target');
  assert.deepEqual([asked.kind, asked.tenant, asked.year], ['mieter', 'Mustermann', '2025']);
  const d = documents.get(r.data.number);
  assert.deepEqual([d.period_from, d.period_to], ['2025-01-01', '2025-12-31']);
  assert.equal((await call('/filed', { method: 'POST', body: body({ key: 'dispatch:VS-0010:tenant', base64: pdf('u'), period_to: '31.12.2025' }) })).status, 400);
});

test('Mietername aus „tenant“, sonst ohne Rechtsform; Unterordner Nebenkosten; der Nachweis liegt neben dem Dokument', async () => {
  const asked = async (key, over) => {
    fx.calls.length = 0;
    const r = await call('/filed', { method: 'POST', body: body({ key, base64: pdf(key), period_to: '2025-12-31', ...over }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { number: r.data.number, ...fx.calls.find(([n]) => n === 'google_drive_filing_target')?.[1] };
  };
  const given = await asked('dispatch:VS-0020:tenant', { tenant: 'Beispiel' });
  assert.deepEqual([given.tenant, given.sub], ['Beispiel', 'nebenkosten']);
  for (const [name, want] of [['Muster Handels GmbH & Co. KG', 'Muster Handels'], ['Beispiel GbR', 'Beispiel'], ['Herr Max Muster', 'Muster'], ['Familie Muster', 'Muster']]) {
    assert.equal((await asked(`dispatch:VS-0021:${name.replace(/\W/g, '')}`, { recipient: { name } })).tenant, want, name);
  }
  const proof = await asked('dispatch:VS-0022:proof', { doc_type: '', beside: given.number, title: 'Versandnachweis' });
  assert.equal(proof.kind, undefined, 'no search: the folder of the document');
  assert.equal(documents.get(proof.number).folder_id, documents.get(given.number).folder_id);
});

test('Mietername: „&“ und Klammern machen keine Firma, zwei Mieter geben alle Nachnamen, Umlaute bleiben ganz', async () => {
  const cases = [['Erika & Max Muster', 'Muster'], ['Erika Muster und Max Beispiel', 'Muster Beispiel'], ['Erika Muster, Max Beispiel', 'Muster Beispiel'], ['Erika Böse', 'Böse'],
    ['Erika Muster (Wohnung 3)', 'Muster'], ['Max von Beispiel', 'von Beispiel'], ['Herr und Frau Muster', 'Muster'], ['Muster & Beispiel', 'Muster Beispiel']];
  for (const [i, [name, want]] of cases.entries()) {
    fx.calls.length = 0;
    const r = await call('/filed', { method: 'POST', body: body({ key: `dispatch:VS-0030:${i}name`, base64: pdf(`n${i}`), recipient: { name } }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(fx.calls.find(([n]) => n === 'google_drive_filing_target')[1].tenant, want, name);
  }
});

test('Der Nachweis folgt nur, wenn das Dokument wirklich im Ordner liegt', async () => {
  const main = await call('/filed', { method: 'POST', body: body({ key: 'dispatch:VS-0040:main', base64: pdf('m40'), main_cat: 'sonstiges_main', doc_type: '', unit: null }) });
  const d = documents.get(main.data.number);
  const proofFolder = async (key) => {
    const r = await call('/filed', { method: 'POST', body: body({ key, base64: pdf(key), main_cat: 'immobilien', doc_type: '', beside: main.data.number, unit: null }) });
    return documents.get(r.data.number).folder_id;
  };
  assert.equal(await proofFolder('dispatch:VS-0040:proof1'), d.folder_id);
  fx.drive[d.drive_id].parent = 'somewhere-else'; // moved by hand
  assert.notEqual(await proofFolder('dispatch:VS-0040:proof2'), d.folder_id, 'moved away');
  fx.drive[d.drive_id].parent = d.folder_id;
  documents.update(d.id, { status: 'review' });
  assert.notEqual(await proofFolder('dispatch:VS-0040:proof3'), d.folder_id, 'not filed');
});

test('/recent: own filed documents of the last days with their text; outgoing post, other people and guests are left out', async () => {
  const { getDb } = require('../lib/db');
  const put = (number, over = {}) => { const d = { owner: ME, status: 'filed', channel: 'mail', created_at: new Date().toISOString(), ...over };
    getDb().prepare("INSERT INTO documents (number, owner, drive_id, status, channel, title, text_excerpt, received_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Bescheid', 'Aktenzeichen AB-1', ?, ?, ?)").run(number, d.owner, `drv-${number}`, d.status, d.channel, d.created_at, d.created_at, d.created_at); };
  put('D900001'); put('D900002', { owner: 'max@beispiel.de' }); put('D900003', { channel: 'app' }); put('D900004', { created_at: '2020-01-01T00:00:00.000Z' }); put('D900005', { status: 'review' });
  const { status, data } = await call('/recent?days=4');
  assert.equal(status, 200);
  assert.deepEqual(data.items.map((d) => [d.number, d.text]), [['D900001', 'Aktenzeichen AB-1']]);
  assert.equal((await call('/recent', { role: 'user' })).status, 403);
});
