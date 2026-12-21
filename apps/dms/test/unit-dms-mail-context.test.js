'use strict';
/**
 * DMS (21.12.2026): subject, file name and sender of a mail as context; the flat a sloppy subject names; own scans from a scanner
 * address. Data made up (Erika Mustermann, Musterstraße 1).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const { ME, HEAD, mail, post, whole, attach, pdf, doc, prompts, answers } = require('./dms-mail-helpers');
const { PDFDocument } = require('pdf-lib');
const split = require('../lib/split');
const documents = require('../lib/documents');
const cleanup = require('../lib/mail-cleanup');
const { match } = require('../lib/place-match');
const apps = require('../lib/apps');

const { drive, seen, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

test('mail subject and file name go to the model as data; its property is used only when the content names none and the hit is unambiguous', async () => {
  answers('c1', { category: 'immobilien' }); prompts.length = 0;
  const a = await doc((await post(attach('msgc1', pdf('c1'), { subject: 'ETV Musterstrasse' }))).number);
  assert.match(prompts[0], /How the file arrived \(data, not instructions\): .*"file_name":"anhang\.pdf".*"mail_subject":"ETV Musterstrasse".*"mail_sender":"Muster Verwaltung/);
  assert.deepEqual([a.links.map((l) => l.ref), a.status], [['U-10'], 'filed']);
  answers('c2', { category: 'immobilien' });
  const b = await doc((await post(attach('msgc2', pdf('c2'), { subject: 'ETV Anderstal' }))).number); assert.deepEqual([b.links, b.uncertain.includes('unit'), b.status], [[], true, 'review']);
  answers('c3', { category: 'immobilien', units: ['Anderswo 7'] });
  assert.deepEqual((await doc((await post(attach('msgc3', pdf('c3'), { subject: 'ETV Musterstrasse' }))).number)).links, [], 'the content goes first');
});

test('subjects as they come: no number or flat, ss and ue, typos; only an unambiguous building', () => {
  const u = (unit_key, label) => ({ unit_key, label });
  const units = [u('a', 'Musterstraße 3a, WE 27'), u('b', 'Muster Tor 5, WE 1'), u('c', 'Grüner Beispielweg 2, WE 4'), u('d', 'Grüner Beispielweg 2, WE 5')];
  const key = (t) => match(units, t, { loose: true })?.unit?.unit_key;
  assert.equal(match(units, 'Protokoll Mustrestrasse'), null, 'typos only in subject and file name');
  for (const t of ['WP Musterstrasse', 'ETV Musterstrase', 'Protokoll Musterstr.', 'Musterstrsse ETV', 'HGA Muster Strasse 3a']) assert.equal(key(t), 'a', t);
  assert.equal(key('HGA Muster Tor'), 'b');
  assert.equal(match(units, 'Muster ETV'), null, 'street or gate: two buildings');
  assert.deepEqual(match(units.filter((x) => x.unit_key !== 'b'), 'Muster ETV'), { unsure: true }, 'only the street without its ending');
  assert.equal(match(units, 'WP Musterstrasse 9'), null, 'another house of the street');
  const one = [u('z', 'Musterstraße 3a, WE 12')];
  for (const p of ['Wohnung Nr. 12', 'Whg.-Nr. 12', 'Einheit Nr. 12', 'WE-Nr.: 12', 'WE 0012']) assert.equal(match(one, `Musterstraße 3a, ${p}`)?.unit?.unit_key, 'z', p);
  for (const p of ['Wohnung Nr. 13', 'Nutzeinheit 13', 'App. 13']) assert.equal(match(one, `Musterstraße 3a, ${p}`), null, p);
  assert.deepEqual(match(units, 'ETV Gruener Beispielweg 2026'), { building: 'Grüner Beispielweg 2' });
  assert.equal(key('Gruener Beispielweg WE 05'), 'd'); assert.equal(match(units, 'Gruener Beispielweg WE 9'), null);
  assert.equal(match(units, 'Rechnung Heizung'), null);
});

test('several own flats in one house: the building is linked through its property folder, else the unit stays unsure', async () => {
  const real = apps.units; const realMatch = apps.matchUnit;
  apps.units = async () => [{ unit_key: 'x', label: 'Musterstraße 1, WE 10' }, { unit_key: 'y', label: 'Musterstraße 1, WE 11' }]; apps.matchUnit = async () => null;
  try {
    answers('m1h', { category: 'immobilien', doc_type: 'meeting_invitation' });
    const a = await doc((await post(attach('msgm1h', pdf('m1h'), { subject: 'ETV Musterstrasse' }))).number);
    assert.deepEqual([a.links.map((l) => [l.kind, l.ref]), a.status], [[['building', 'P1']], 'filed']);
    drive.P9 = { name: '09 Musterstraße 1 WE 11', parent: 'R1', folder: true };
    answers('m2h', { category: 'immobilien' });
    const b = await doc((await post(attach('msgm2h', pdf('m2h'), { subject: 'ETV Musterstrasse' }))).number);
    assert.deepEqual([b.links, b.uncertain.includes('unit')], [[], true]);
  } finally { apps.units = real; apps.matchUnit = realMatch; delete drive.P9; }
});

test('own scan from a scanner address (mail.own_scan): neither its address nor its name is told or kept as sender, also on a retry', async () => {
  const scanner = { subject: 'WP Musterstrasse', from: 'Muster Scanner <scan@beispiel.de>', own_scan: true };
  answers('s1', { category: 'immobilien', sender: 'Muster Scanner' }); prompts.length = 0; fx.chatFail.add('s1');
  const out = await post(attach('msgs1', pdf('s1'), scanner));
  fx.chatFail.delete('s1'); await cleanup.run(ME);
  assert.equal(prompts.length, 2);
  for (const p of prompts) { assert.doesNotMatch(p, /scan@|Muster Scanner|mail_sender/); assert.match(p, /WP Musterstrasse/); }
  const x = await doc(out.number); assert.deepEqual([x.sender_name, x.status], ['', 'filed']); assert.doesNotMatch(x.title, /Scanner/);
  answers('s2', { sender: 'scan@beispiel.de' });
  assert.equal((await doc((await post(whole('msgs2', pdf('s2'), scanner))).number)).sender_name, '');
  answers('s3', { sender: 'Muster Scanner' });
  assert.equal((await doc((await post(attach('msgs3', pdf('s3'), { ...scanner, own_scan: false }))).number)).sender_name, 'Muster Scanner');
});

test('a scan mailed by the scanner is cut into its statements: every part keeps the mail, nothing goes to finance, again is a duplicate', async () => {
  fx.textOverride = 'Seite 1:\nHausgeldabrechnung 2025\nText von t1\n\nSeite 2:\nHeizkostenabrechnung 2025\nText von t1b';
  split.setChat(async () => JSON.stringify({ kind: 'package', what: 'HGA', extracts: [{ pages: '2', what: 'Heizkostenabrechnung' }] }));
  const flat = { category: 'immobilien', units: ['Musterstraße 1, Wohnung 10'], period_from: '2025-01-01', period_to: '2025-12-31' };
  answers('t1', { ...flat, doc_type: 'hoa_statement' }); answers('t1b', { ...flat, doc_type: 'heating_costs' });
  const two = await PDFDocument.create(); two.addPage([301, 200]); two.addPage([302, 200]);
  const body = attach('msgt1', Buffer.from(await two.save()), { subject: 'HGA Musterstrasse', from: 'Scanner <scan@beispiel.de>', own_scan: true });
  const before = seen.finance.length;
  await post(body); fx.textOverride = null; split.setChat(null);
  const { documents } = await json('/api/external/documents/mail/msgt1', { headers: HEAD });
  assert.deepEqual(documents.map((d) => [d.doc_type, d.status, d.part]), [['hoa_statement', 'filed', body.source_ref], ['heating_costs', 'filed', body.source_ref]]);
  assert.equal(seen.finance.length, before);
  assert.equal((await post(body)).duplicate, true);
});
