'use strict';
/** Bezahlkonto (21.12.2026): default private main account, property account for a flat, kept when changed by hand. Data made up. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-payacc-'));
const { getDb } = require('../lib/db');
const payments = require('../lib/payments');
const pa = require('../lib/pay-account');

test.before(() => {
  const db = getDb(); const at = '2026-12-01';
  const acc = db.prepare('INSERT INTO accounts (name, scope, updated_at) VALUES (?, ?, ?)');
  for (const [n, s] of [['Girokonto Muster', 'haushalt'], ['Tagesgeld Muster', 'haushalt'], ['MGD, Musterstraße 3a - WE27', 'immobilien'], ['MGD, Musterstraße 3a - WE27a.01 - Kaution', 'treuhand'], ['BLN, Beispielweg 20 - WE30, WE31', 'immobilien']]) acc.run(n, s, at);
  const tx = db.prepare('INSERT INTO transactions (account, booked_on, amount_cents, hash, created_at) VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < 3; i += 1) tx.run('Girokonto Muster', at, -100, `h${i}`, at);
  tx.run('Tagesgeld Muster', at, 100, 'h9', at);
  const unit = db.prepare('INSERT INTO estate_units (unit_key, address, unit) VALUES (?, ?, ?)');
  unit.run('39104, Magdeburg, Musterstraße 3a, WE 27 – WE 27', '39104, Magdeburg, Musterstraße 3a, WE 27', 'WE 27');
  unit.run('14057, Berlin, Beispielweg 20, WE 31 – WE 31', '14057, Berlin, Beispielweg 20, WE 31', 'WE 31');
  unit.run('10115, Berlin, Ohnekonto 1 – WE 01', '10115, Berlin, Ohnekonto 1', 'WE 01');
});

test('Vorbelegung: privates Hauptkonto, bei Wohnungen das Konto der Immobilie (nie Kaution)', () => {
  assert.equal(pa.privateMain(), 'Girokonto Muster');
  assert.equal(pa.forUnit('39104, Magdeburg, Musterstraße 3a, WE 27 – WE 27'), 'MGD, Musterstraße 3a - WE27');
  assert.equal(pa.forUnit('14057, Berlin, Beispielweg 20, WE 31 – WE 31'), 'BLN, Beispielweg 20 - WE30, WE31');
  assert.equal(pa.defaultFor({ unit_key: '10115, Berlin, Ohnekonto 1 – WE 01' }), 'Girokonto Muster');
  const { id } = payments.create({ payee: 'Praxis Muster', amount_cents: 1000, reference: 'R1', invoice_no: 'R1' }, 'a');
  assert.equal(payments.get(id).paid_from, 'Girokonto Muster');
  const { id: flat } = payments.create({ payee: 'Heizung Muster', amount_cents: 2000, reference: 'R2', invoice_no: 'R2', unit_key: '39104, Magdeburg, Musterstraße 3a, WE 27 – WE 27' }, 'a');
  assert.equal(payments.get(flat).paid_from, 'MGD, Musterstraße 3a - WE27');
});

test('Wohnung geändert: Konto folgt, außer es wurde von Hand gewählt; bezahlt und wieder offen behält es', () => {
  const { id } = payments.create({ payee: 'Dach Muster', amount_cents: 3000, reference: 'R3', invoice_no: 'R3' }, 'a');
  payments.update(id, { unit_key: '14057, Berlin, Beispielweg 20, WE 31 – WE 31' });
  assert.equal(payments.get(id).paid_from, 'BLN, Beispielweg 20 - WE30, WE31');
  payments.update(id, { paid_from: 'Tagesgeld Muster' });
  payments.update(id, { unit_key: '39104, Magdeburg, Musterstraße 3a, WE 27 – WE 27' });
  assert.equal(payments.get(id).paid_from, 'Tagesgeld Muster');
  assert.throws(() => payments.update(id, { paid_from: 'Gibt es nicht' }), /Konto unbekannt/);
  payments.setStatus(id, 'paid', { on: '2026-12-02', by: 'a' }); assert.equal(payments.get(id).paid_from, 'Tagesgeld Muster');
  payments.setStatus(id, 'open', {}); assert.equal(payments.get(id).paid_from, 'Tagesgeld Muster');
  getDb().prepare('UPDATE payments SET paid_from = NULL WHERE id = ?').run(id);
  payments.list('open'); assert.ok(payments.get(id).paid_from); // older orders get the default with the list
});
