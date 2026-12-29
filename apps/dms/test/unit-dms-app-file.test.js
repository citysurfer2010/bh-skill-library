'use strict';
/** DMS: another app reads the bytes of one document (GET /api/external/documents/:ref/file), admins only. Data made up. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');

const SECRET = 'k'.repeat(40);
before(fx.setup); after(fx.teardown);

const get = async (ref, headers) => {
  const r = await fetch(`${fx.t.base}/api/external/documents/${ref}/file`, { headers });
  return { http: r.status, ...(await r.json()) };
};
const as = (email, role = 'admin') => ({ 'x-act-as-secret': SECRET, 'x-act-as-email': email, 'x-act-as-role': role });

test('Datei lesen: nur App-Schlüssel und Admin, nur PDF', async () => {
  fx.drive.d1 = { name: 'hausgeld.pdf', pdf: Buffer.from('%PDF-1.4 hausgeld') };
  fx.drive.d2 = { name: 'notiz.txt', pdf: Buffer.from('keine PDF') };
  const doc = documents.create({ drive_id: 'd1', file_name: 'hausgeld.pdf' }, 'admin@beispiel.de');
  const other = documents.create({ drive_id: 'd2', file_name: 'notiz.txt' }, 'admin@beispiel.de');
  const out = await get(doc.number, as('admin@beispiel.de'));
  assert.equal(out.http, 200);
  assert.equal(Buffer.from(out.base64, 'base64').toString(), '%PDF-1.4 hausgeld');
  assert.equal(out.name, 'hausgeld.pdf');
  assert.equal((await get(doc.number, {})).http, 401);
  assert.equal((await get(doc.number, as('admin@beispiel.de', 'user'))).http, 403);
  assert.equal((await get('D999999', as('admin@beispiel.de'))).http, 404);
  assert.equal((await get(other.number, as('admin@beispiel.de'))).http, 415);
});

test('Suche nach Art und Wohnung (Kündigung für BH Immobilien), mit Kanal und Eingang', async () => {
  const links = require('../lib/links');
  const hit = documents.create({ drive_id: 'd3', file_name: 'kuendigung.pdf', main_cat: 'immobilien', doc_type: 'termination', channel: 'mail' }, 'admin@beispiel.de');
  documents.create({ drive_id: 'd4', file_name: 'anderes.pdf', main_cat: 'immobilien', doc_type: 'termination' }, 'admin@beispiel.de');
  links.add(hit.id, { kind: 'unit', ref: 'k-1' });
  const r = await fetch(`${fx.t.base}/api/external/documents?main=immobilien&type=termination&link=unit:k-1`, { headers: as('admin@beispiel.de') });
  const { items } = await r.json();
  assert.deepEqual(items.map((d) => [d.number, d.doc_type, d.channel, !!d.received_at]), [[hit.number, 'termination', 'mail', true]]);
});
