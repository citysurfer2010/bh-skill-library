'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { state, reset, run, signer, line, page } = require('./fake.js');
const { signatureFields } = require('../lib/fields.js');
const { parseBbox, textOf } = require('../lib/pdftext.js');
const { fileName } = require('../lib/names.js');
const texts = require('../lib/texts.js');

test.beforeEach(reset);

test('file name JJMMTT_Art_Objekt_Person with the date of Berlin', () => {
  const at = new Date('2026-12-31T23:30:00Z');
  assert.equal(fileName({ kind: 'Mietvertrag', object: 'Musterstraße 3a WE1', person: 'Mustermann' }, at), '270101_Mietvertrag_Musterstraße-3a-WE1_Mustermann.pdf');
  assert.equal(fileName({ kind: '../x/y' }, at), '270101_x-y.pdf');
});

test('without DocHub: the PDF lies in the Drive folder, references are remembered, the task is added once', async () => {
  const args = { source: 'D000001', signers: [signer], case: 'V000001', tenancy: 'RA-0001' };
  const first = await run('prepare', args);
  assert.match(first, /^Vorbereitet: \d{6}_Mietvertrag_Musterstraße-3a-WE1_Mustermann\.pdf\nDrive: https:\/\/drive/);
  assert.match(first, /DocHub direkt nicht möglich/);
  assert.match(first, /Sign Request/);
  assert.match(first, /Seite 1: Unterschrift und Datum \(rechts\)/);
  assert.match(first, /Begleittext de:/);
  assert.doesNotMatch(first, /\p{Extended_Pictographic}/u);
  assert.deepEqual([state.files[0].appProperties.case, state.files[0].appProperties.tenancy], ['V000001', 'RA-0001']);
  assert.equal(state.tasks[0].kind, 'link');
  const again = await run('prepare', args);
  assert.match(again, /Schon vorbereitet/);
  assert.match(again, /gibt es schon/);
  assert.equal(state.files.length, 1);
  assert.equal(state.tasks.length, 1);
});

test('another source under the same name gets a number, a broken case app does not lose the file', async () => {
  await run('prepare', { source: 'D000001', signers: [signer] });
  state.down.add('cases');
  const out = await run('prepare', { source: 'https://docs.google.com/document/d/abcdefghij123/edit', signers: [signer], case: 'V000001', kind: 'Mietvertrag' });
  assert.equal(state.files.length, 2);
  assert.match(state.files[1].name, /_Mustermann-2\.pdf$/);
  assert.match(out, /Aufgabe am Vorgang nicht angelegt/);
});

test('refuses without a valid signer or source', async () => {
  await assert.rejects(run('prepare', { source: 'D000001', signers: [{ name: 'Erika', email: 'nope' }] }), /email/);
  await assert.rejects(run('prepare', { source: '../etc', signers: [signer] }), /source/);
  await assert.rejects(run('prepare', { source: 'D000001', signers: [signer], tenancy: 'RA-0009' }), /nicht gefunden/);
  assert.equal(state.files.length, 0);
});

test('signature lines: the name is sure, a role only is unsure, the rest is reported', () => {
  const pages = [page(line(100, [60, 'Text'])), page(line(700, [60, '_______________']), line(715, [60, 'Mieter'])), page(line(700, [60, 'Unterschrift'], [140, 'Zeuge']))];
  const found = signatureFields(pages, [{ name: 'Erika Mustermann', role: 'Mieter' }, { name: 'Max Beispiel' }]);
  assert.deepEqual(found.people[0].fields.map((f) => [f.page, f.sure, f.x, f.y]), [[2, false, 60, 132]]);
  assert.deepEqual(found.people[1].fields, []);
  assert.deepEqual(found.unassigned, [3]);
  const out = texts.fieldLines(found).join('\n');
  assert.match(out, /unsicher/);
  assert.match(out, /keine eigene Zeile/);
  assert.match(texts.fieldLines(signatureFields([page()], [signer])).join(), /Scan/);
});

test('reads lines and words with their place from pdftotext', () => {
  const pages = parseBbox('<page width="595.0" height="842.0"><line xMin="1" yMin="2" xMax="3" yMax="4"><word xMin="1" yMin="2" xMax="3" yMax="4">M&amp;M</word></line></page>');
  assert.deepEqual(pages[0].lines[0].words[0], { x0: 1, y0: 2, x1: 3, y1: 4, t: 'M&M' });
  assert.equal(textOf(pages), 'M&M');
});

test('legal hints and messages per language', () => {
  const hints = (kind, text, longTerm) => texts.legalHints({ kind, text, longTerm }).join('\n');
  assert.match(hints('Mietvertrag', 'Der Vertrag ist befristet.'), /§ 550/);
  assert.match(hints('Mietvertrag', '', true), /§ 550/);
  assert.match(hints('Mietvertrag', 'Es gilt eine Staffelmiete.'), /557a/);
  assert.match(hints('Kündigung', ''), /568/);
  assert.equal(hints('Protokoll', 'Kündigung'), '');
  const msg = texts.messages([signer, { name: 'John Doe', language: 'en' }], 'a.pdf');
  assert.equal(msg.length, 2);
  assert.match(msg[1], /Hello John Doe/);
});

test('a couple: each line gets exactly one person, an ambiguous surname gets none', () => {
  const couple = [{ name: 'Erika Mustermann', role: 'Mieter' }, { name: 'Max Mustermann', role: 'Mieter' }];
  const under = (label) => [line(700, [60, '_______________']), line(715, [60, label])];
  const pages = [page(...under('Max Mustermann')), page(...under('Erika Mustermann')), page(...under('Mustermann')), page(...under('Mieter'))];
  const found = signatureFields(pages, couple);
  assert.deepEqual(found.people.map((p) => p.fields.map((f) => f.page)), [[2], [1]]);
  assert.deepEqual(found.unassigned, [3, 4]);
});
