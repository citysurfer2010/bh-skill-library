'use strict';
/** Bank match and scans (21.12.2026): paid when the transfer shows up, the account is kept; scans read as page images. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-match-'));
const { getDb } = require('../lib/db');
const payments = require('../lib/payments');
const { matchBank } = require('../lib/payment-match');
const extract = require('../lib/payment-extract');
const llm = require('../lib/llm');

const IBAN = 'DE02120300000000202051';
let n = 0;
function booking(account, on, cents, { text = '', counterparty = '', iban = null } = {}) {
  n += 1;
  return getDb().prepare("INSERT INTO transactions (account, booked_on, amount_cents, text, counterparty, counterparty_iban, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-01')")
    .run(account, on, cents, text, counterparty, iban, `h${n}`).lastInsertRowid;
}
const order = (o) => {
  const id = payments.create({ source: 'manual', payee: 'Stadtwerke Musterstadt', iban: IBAN, amount_cents: 6100, invoice_no: 'R-2026-77', invoice_on: '2026-12-15', ...o }, 'erika@beispiel.de').id;
  getDb().prepare("UPDATE payments SET created_at = '2026-12-15T08:00:00.000Z' WHERE id = ?").run(id); // entered before it was paid
  return id;
};

test.before(() => {
  const db = getDb();
  db.prepare("INSERT INTO accounts (name, scope, updated_at) VALUES ('Giro Privat', 'haushalt', '2026-12-01'), ('Giro Holding', 'immobilien', '2026-12-01')").run();
});

test('paid from the bank: same amount out, after the invoice, with the IBAN; account kept, booking used once', () => {
  const a = order({}); const b = order({ invoice_no: 'R-2026-78' });
  booking('Giro Privat', '2026-12-01', -6100, { iban: IBAN }); // long before the invoice
  booking('Giro Privat', '2026-12-18', 6100, { iban: IBAN }); // money in, not out
  const tx = booking('Giro Holding', '2026-12-19', -6100, { text: 'SEPA R-2026-77', iban: 'DE02 1203 0000 0000 2020 51' });
  assert.equal(matchBank(), 1, 'one booking pays one order');
  const p = payments.get(a);
  assert.deepEqual([p.status, p.paid_on, p.paid_from, p.paid_by, p.tx_id], ['paid', '2026-12-19', 'Giro Holding', 'Kontoabgleich', Number(tx)]);
  assert.equal(payments.get(b).status, 'open');
});

test('other signs: invoice number in the text or the payee name; two candidates or no sign: stays open', () => {
  const byRef = order({ iban: '', amount_cents: 2500, invoice_no: 'KD-55123' });
  booking('Giro Privat', '2026-12-20', -2500, { text: 'Rechnung KD 55123 Dezember', counterparty: 'Irgendwer' });
  const byName = order({ iban: '', amount_cents: 4900, invoice_no: '', payee: 'Verlag Beispielblatt GmbH' });
  booking('Giro Privat', '2026-12-20', -4900, { counterparty: 'BEISPIELBLATT VERTRIEB' });
  const twice = order({ iban: '', amount_cents: 1200, invoice_no: 'X-9999', payee: 'Doppelt AG' });
  booking('Giro Privat', '2026-12-20', -1200, { text: 'X-9999' }); booking('Giro Holding', '2026-12-21', -1200, { text: 'X-9999' });
  const noSign = order({ iban: '', amount_cents: 3300, invoice_no: '', payee: 'Ohne Spur' });
  booking('Giro Privat', '2026-12-20', -3300, { counterparty: 'Ganz anders' });
  payments.list('open'); // the list runs the match
  assert.equal(payments.get(byRef).paid_from, 'Giro Privat');
  assert.equal(payments.get(byName).status, 'paid');
  assert.equal(payments.get(twice).status, 'open', 'not sure which one');
  assert.equal(payments.get(noSign).status, 'open', 'amount alone is not enough');
});

test('by hand: the account it was paid from; unknown accounts refused; reopening keeps the Bezahlkonto (Matti 21.12.2026)', () => {
  const id = order({ amount_cents: 777, invoice_no: 'H-1' });
  payments.setStatus(id, 'paid', { on: '2026-12-21', by: 'erika@beispiel.de', from: 'Giro Holding' });
  assert.equal(payments.get(id).paid_from, 'Giro Holding');
  assert.throws(() => payments.setStatus(id, 'paid', { on: '2026-12-21', from: 'Gibt es nicht' }), /Konto unbekannt/);
  payments.setStatus(id, 'open'); assert.equal(payments.get(id).paid_from, 'Giro Holding');
});

/** A PDF like a scanner makes it: no text, one grey picture per page. */
function scannedPdf() {
  const w = 320; const h = 400; const pixels = Buffer.alloc(w * h, 200);
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 400] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>'];
  const content = 'q 320 0 0 400 0 0 cm /Im1 Do Q';
  const parts = []; const offsets = []; let size = 0;
  const add = (b) => { parts.push(b); size += b.length; };
  add(Buffer.from('%PDF-1.4\n'));
  objs.forEach((o, i) => { offsets.push(size); add(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`)); });
  offsets.push(size); add(Buffer.from(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`)); add(pixels); add(Buffer.from('\nendstream\nendobj\n'));
  offsets.push(size); add(Buffer.from(`5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`));
  const xref = size;
  add(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts);
}

test('a scanned PDF is read from its page picture by the image model', async () => {
  let seen = null;
  llm.chat = async (req) => { seen = req; return JSON.stringify({ is_invoice: true, payee: 'Praxis Beispiel', iban: IBAN, amount: '84,20' }); };
  const r = await extract.read({ buffer: scannedPdf(), mime: 'application/pdf' });
  assert.equal(r.fields.amount_cents, 8420); assert.equal(r.note, '');
  const img = seen.messages[1].content.find((c) => c.type === 'image_url');
  assert.match(img.image_url.url, /^data:image\/png;base64,iVBOR/);
});
