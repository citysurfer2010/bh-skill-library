'use strict';
/** Zahlungen (21.12.2026): IBAN, GiroCode, drafts from invoices, duplicates, paid with the day, API with scope. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Own database: the suite run and the coverage run must not see each other's orders.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-payments-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
getDb();
const iban = require('../lib/iban');
const epc = require('../lib/epc');
const qr = require('../lib/qr-svg');
const payments = require('../lib/payments');
const extract = require('../lib/payment-extract');
const llm = require('../lib/llm');
const apiKeys = require('../lib/api-keys');

const IBAN = 'DE02120300000000202051'; // public example IBAN
const ADMIN = { as: 'admin@beispiel.de', role: 'admin' };
let answer = '{}'; let seen = null;
llm.chat = async (req) => { seen = req; return answer; };

test('IBAN: check digits, spaces, groups of four', () => {
  assert.equal(iban.valid('de02 1203 0000 0000 2020 51'), true);
  assert.equal(iban.valid('DE02120300000000202052'), false);
  assert.equal(iban.valid('kein'), false);
  assert.equal(iban.format(IBAN), 'DE02 1203 0000 0000 2020 51');
  assert.equal(iban.validBic('BYLADEM1001'), true); assert.equal(iban.validBic('xx'), false);
});

test('GiroCode: exact lines after EPC069-12, umlauts in UTF-8, at most 331 bytes, nothing without the basics', () => {
  const p = { payee: 'Müller Gebäudeservice', iban: IBAN, bic: '', amount_cents: 123456, reference: 'Rechnung 4711', invoice_no: '4711' };
  assert.equal(epc.payload(p), ['BCD', '002', '1', 'SCT', '', 'Müller Gebäudeservice', IBAN, 'EUR1234.56', '', '', 'Rechnung 4711'].join('\n'));
  const long = epc.payload({ ...p, payee: 'Ä'.repeat(90), reference: 'ö'.repeat(200) });
  assert.ok(Buffer.byteLength(long) <= epc.MAX_BYTES); assert.equal(long.split('\n')[5].length, 70);
  assert.equal(epc.payload({ ...p, iban: 'DE00' }), null);
  assert.deepEqual(epc.missing({}), ['Empfänger', 'gültige IBAN', 'Betrag']);
  assert.equal(epc.remittance({ reference: 'Kd 5', invoice_no: '77' }), 'Kd 5 Rechnung 77');
  const svg = qr.svg(epc.payload(p), 'QR <x>');
  assert.match(svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"/); assert.match(svg, /aria-label="QR x"/); assert.match(svg, /<path fill="#000" d="M/);
});

test('amounts and model answers: German and English numbers, invalid IBAN dropped and marked uncertain', () => {
  assert.equal(extract.cents('1.234,56 €'), 123456); assert.equal(extract.cents('1,234.56'), 123456); assert.equal(extract.cents('49'), 4900); assert.equal(extract.cents('-'), null);
  const n = extract.normalize('Hier: {"payee":"Stadtwerke Beispiel","iban":"DE02120300000000202052","amount":"61,00","invoice_no":"R-9","due_date":"2027-01-15","invoice_date":"15.12."}');
  assert.equal(n.fields.iban, ''); assert.equal(n.fields.amount_cents, 6100); assert.equal(n.fields.reference, 'Rechnung R-9'); assert.equal(n.fields.invoice_on, null);
  assert.deepEqual(n.fields.uncertain, ['iban']); assert.equal(n.isInvoice, true);
  assert.equal(extract.normalize('{"amount":"10","currency":"USD"}').fields.amount_cents, null);
  assert.deepEqual(extract.normalize('kaputt').fields.uncertain, ['payee', 'iban', 'amount_cents', 'due_on', 'reference']);
});

test('orders: duplicates refused, a changed field is no longer uncertain, paid with the day and back', () => {
  const a = payments.create({ payee: 'Wasserwerk Beispiel', iban: IBAN, amount_cents: 2500, invoice_no: 'W-1', source: 'upload', uncertain: ['due_on', 'payee'] }, 'erika@beispiel.de');
  assert.equal(a.duplicate, false);
  assert.deepEqual(payments.create({ payee: 'x', iban: IBAN, amount_cents: 2500, invoice_no: 'W-1' }, 'erika@beispiel.de'), { id: a.id, duplicate: true });
  const m = payments.create({ source: 'mail', source_ref: 'm1', payee: 'A' }, 'erika@beispiel.de');
  assert.equal(payments.create({ source: 'mail', source_ref: 'm1', payee: 'B' }, 'erika@beispiel.de').id, m.id);
  payments.update(a.id, { payee: 'Wasserwerk Beispiel GmbH' }); assert.deepEqual(payments.get(a.id).uncertain, ['due_on']);
  assert.throws(() => payments.update(a.id, { iban: 'DE00 1234' }), /IBAN/);
  assert.throws(() => payments.update(a.id, { amount_cents: -5 }), /Betrag/);
  payments.setStatus(a.id, 'paid', { on: '2026-12-20', by: 'erika@beispiel.de' });
  assert.equal(payments.get(a.id).paid_on, '2026-12-20'); assert.equal(payments.list('paid').items[0].id, a.id);
  payments.setStatus(a.id, 'open'); assert.equal(payments.get(a.id).paid_on, null);
  payments.setStatus(m.id, 'cancelled'); assert.equal(payments.create({ source: 'mail', source_ref: 'm1', payee: 'C' }, 'x').duplicate, false, 'a cancelled order does not block');
  assert.throws(() => payments.setStatus(a.id, 'weg'), /Status/);
});

test('page API: upload a photo becomes a draft, QR, file, paid; no access without finance rights', async () => {
  const t = await startApp(); const origin = { headers: { origin: t.base } };
  try {
    answer = JSON.stringify({ is_invoice: true, payee: 'Gärtnerei Beispiel', iban: IBAN, amount: '80,00', invoice_no: 'G-3', due_date: '2027-01-10' });
    const form = new FormData(); form.append('file', new Blob([Buffer.from('fakejpeg')], { type: 'image/jpeg' }), 'Rechnung Gärtnerei.jpg');
    const send = (body) => fetch(`${t.base}/api/payments/upload`, { method: 'POST', body, headers: { 'x-user-email': ADMIN.as, 'x-user-role': 'admin', origin: t.base } });
    const up = await send(form);
    assert.equal(up.status, 201); const { payment } = await up.json();
    assert.equal(payment.amount_cents, 8000); assert.equal(payment.source, 'upload'); assert.equal(payment.has_file, true); assert.deepEqual(payment.qr_missing, []);
    assert.equal(seen.messages[1].content[1].type, 'image_url');
    const svg = await t.call(`/api/payments/${payment.id}/qr.svg`, ADMIN); assert.equal(svg.status, 200); assert.match(await svg.text(), /^<svg/);
    const file = await t.call(`/api/payments/${payment.id}/file`, ADMIN); assert.equal(file.headers.get('content-type'), 'image/jpeg');
    const bad = new FormData(); bad.append('file', new Blob(['x'], { type: 'text/html' }), 'a.html');
    assert.equal((await send(bad)).status, 415);
    const paid = await t.call(`/api/payments/${payment.id}/status`, { ...ADMIN, method: 'POST', ...origin, body: { status: 'paid', on: '2026-12-21' } });
    assert.equal((await paid.json()).paid_on, '2026-12-21');
    const empty = await t.call('/api/payments', { ...ADMIN, method: 'POST', ...origin, body: { payee: 'Ohne IBAN' } }); const e = (await empty.json()).payment;
    assert.equal((await t.call(`/api/payments/${e.id}/qr.svg`, ADMIN)).status, 409);
    assert.equal((await t.call('/api/payments', { as: 'gast@beispiel.de', role: 'user' })).status, 403);
    assert.equal((await t.call(`/api/payments/${e.id}`, { ...ADMIN, method: 'DELETE', ...origin })).status, 200);
  } finally { await t.close(); }
});

test('API for Zottel: scope payments, mail text read into a draft, adverts and debits skipped, same mail once', async () => {
  const t = await startApp();
  const key = apiKeys.create({ ownerId: 'admin@beispiel.de', label: 'Zottel', scopes: 'payments' }).key;
  const other = apiKeys.create({ ownerId: 'admin@beispiel.de', label: 'x', scopes: 'finance' }).key;
  const post = (k, body) => t.call('/api/external/payments', { method: 'POST', body, headers: { authorization: `Bearer ${k}` } });
  try {
    assert.equal((await post(other, { source: 'mail', source_ref: 'x' })).status, 403);
    answer = JSON.stringify({ is_invoice: true, payee: 'Verlag Beispiel', iban: IBAN, amount: '49.00', reference: 'Abo 1' });
    const r = await post(key, { source: 'mail', source_ref: 'mail-1', source_title: 'Ihre Rechnung', source_url: 'https://mail.google.com/mail/u/0/#all/mail-1', text: 'Rechnung … bitte überweisen' });
    assert.equal(r.status, 201); const made = await r.json(); assert.equal(made.payment.source_url, 'https://mail.google.com/mail/u/0/#all/mail-1');
    assert.equal((await (await post(key, { source: 'mail', source_ref: 'mail-1', text: 'nochmal' })).json()).duplicate, true);
    answer = '{"is_invoice":true,"already_paid":true}';
    assert.deepEqual(await (await post(key, { source: 'drive', source_ref: 'file-2', text: 'wird abgebucht' })).json(), { skipped: 'already_paid' });
    answer = '{"is_invoice":false}';
    assert.deepEqual(await (await post(key, { source: 'mail', source_ref: 'mail-3', text: 'Newsletter' })).json(), { skipped: 'not_invoice' });
    assert.equal((await post(key, { source: 'upload', source_ref: 'a' })).status, 400);
    const list = await (await t.call('/api/external/payments?status=open', { headers: { authorization: `Bearer ${key}` } })).json();
    assert.ok(list.items.some((p) => p.source_ref === 'mail-1'));
  } finally { await t.close(); }
});

test('app call for a user: act-as secret, finance access of that user, Drive file stored with the order', async () => {
  const secretFile = path.join(process.env.DATA_DIR, 'act-as'); fs.writeFileSync(secretFile, 'x'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;
  const t = await startApp();
  const call = (body, h = {}) => t.call('/api/external/payments' + (body ? '' : '/may'), { method: body ? 'POST' : 'GET', body, headers: { 'x-act-as-secret': 'x'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin', ...h } });
  try {
    assert.deepEqual(await (await call()).json(), { may: true, as: 'admin@beispiel.de' });
    assert.equal((await call(null, { 'x-act-as-secret': 'y'.repeat(40) })).status, 401);
    assert.equal((await call(null, { 'x-act-as-role': 'user', 'x-act-as-email': 'gast@beispiel.de' })).status, 403, 'no finance access, no orders');
    assert.equal((await call(null, { 'x-act-as-email': 'kein' })).status, 400);
    answer = JSON.stringify({ is_invoice: true, payee: 'Praxis Beispiel', iban: IBAN, amount: '120,50' });
    const r = await call({ source: 'drive', source_ref: 'file-9', source_title: 'Rechnung.png', file: { name: 'Rechnung.png', mime: 'image/png', base64: Buffer.from('png').toString('base64') } });
    assert.equal(r.status, 201); const { payment } = await r.json();
    assert.equal(payment.has_file, true); assert.equal(payment.amount_cents, 12050); assert.equal(payments.get(payment.id).created_by, 'admin@beispiel.de');
    assert.equal((await call({ source: 'drive', source_ref: 'file-10', file: { name: 'a.exe', mime: 'application/x-msdownload', base64: 'AA==' } })).status, 415);
    // counterparties for the contacts app: same callers, payees with IBAN
    const h = { headers: { 'x-act-as-secret': 'x'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } };
    const cp = await (await t.call('/api/external/counterparties', h)).json();
    assert.ok(cp.items.some((x) => x.name === 'Praxis Beispiel' && x.iban === IBAN && x.source === 'payments'));
    assert.equal((await t.call('/api/external/counterparties', { headers: { ...h.headers, 'x-act-as-role': 'user', 'x-act-as-email': 'gast@beispiel.de' } })).status, 403);
  } finally { await t.close(); delete process.env.BH_ACT_AS_FILE; }
});
