'use strict';
/** Tables and letters people can use as they are: German formats, readable layout. */
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../lib/sheet-table.js');
const { letterHtml, bodyHtml, today } = require('../lib/letter-html.js');
const { fitRequests } = require('../lib/letter-fit.js');

test('amounts and dates become real values, written the German or the English way', () => {
  assert.equal(t.toNumber('1.234,56 €'), 1234.56); assert.equal(t.toNumber('49.00 EUR'), 49); assert.equal(t.toNumber('49,5'), 49.5); assert.equal(t.toNumber(10.29), 10.29);
  assert.equal(t.toNumber('49 € im Monat'), null);
  assert.equal(t.toSerial('07.12.2026'), t.toSerial('2026-12-07')); assert.equal(t.toSerial('01.01.1900'), 2); assert.equal(t.toSerial('morgen'), null);
  assert.deepEqual(t.cell({ type: 'euro' }, '49,00 €'), { userEnteredValue: { numberValue: 49 } });
  assert.deepEqual(t.cell({ type: 'euro' }, 'ca. 71 €'), { userEnteredValue: { stringValue: 'ca. 71 €' } });
  assert.deepEqual(t.cell({ type: 'check' }, 'ja'), { userEnteredValue: { boolValue: true } });
  assert.equal(t.cell({ type: 'link' }, 'https://x.de').textFormatRuns[0].format.link.uri, 'https://x.de');
});

test('a sheet: header fixed with filter and colour, formats per column, dropdown, totals', () => {
  const sheet = t.normalize([{ columns: [{ title: 'Anbieter' }, { title: 'Betrag', type: 'euro' }, { title: 'Status', type: 'choice', options: ['offen', 'erledigt'] }, { title: 'Seit', type: 'date' }], rows: [['Zeitung', '49,00', 'offen', '01.01.2025'], ['Strom', 61, 'offen', '']], totals: true }])[0];
  assert.equal(sheet.name, 'Übersicht');
  const req = t.sheetRequests(7, sheet); const kinds = req.map((r) => Object.keys(r)[0]);
  for (const k of ['updateCells', 'repeatCell', 'updateDimensionProperties', 'setDataValidation', 'addBanding', 'setBasicFilter']) assert.ok(kinds.includes(k), k);
  assert.equal(req[0].updateCells.rows[1].values[1].userEnteredValue.numberValue, 49);
  const euro = req.find((r) => r.repeatCell?.range.startColumnIndex === 1 && r.repeatCell.range.startRowIndex === 1);
  assert.equal(euro.repeatCell.cell.userEnteredFormat.numberFormat.pattern, '#,##0.00 €');
  const total = req.at(-1).updateCells.rows[0].values;
  assert.equal(total[0].userEnteredValue.stringValue, 'Summe'); assert.equal(total[1].userEnteredValue.formulaValue, '=SUM(B2:B3)'); assert.deepEqual(total[2], {});
  assert.ok(t.width({ title: 'A' }, [['x'.repeat(500)]], 0) <= 360);
});

test('wrong input is explained', () => {
  assert.match(t.problem([]), /sheets fehlt/); assert.match(t.problem([{ columns: [{ title: 'A', type: 'geld' }] }]), /type/);
  assert.equal(t.problem([{ columns: [{ title: 'A' }], rows: [['x']] }]), null);
});

test('a letter in the German layout: sender line, address, date right, subject bold, closing', () => {
  const { html } = letterHtml({ sender: 'Max Muster\nWeg 1\n10115 Berlin', recipient: ['Verlag GmbH', 'Kundenservice', 'Straße 2', '09111 Chemnitz'], place: 'Berlin', date: '08.12.2026', subject: 'Kündigung Abo 517035', body: 'hiermit kündige ich.\n\n- Punkt eins\n- Punkt zwei', enclosures: 'Vollmacht' });
  assert.match(html, /<u>Max Muster · Weg 1 · 10115 Berlin<\/u>/);
  assert.match(html, /text-align:right">Berlin, 08\.12\.2026/);
  assert.match(html, /font-size:10pt;line-height:1">Verlag GmbH/, 'the address stays inside the window');
  assert.match(html, /<b>Kündigung Abo 517035<\/b>/);
  assert.match(html, /Sehr geehrte Damen und Herren,/); assert.match(html, /Mit freundlichen Grüßen/);
  assert.match(html, /<li[^>]*>Punkt eins<\/li>/); assert.match(html, /Anlagen/);
  assert.match(letterHtml({ sender: 'A', recipient: 'B', subject: 'S', body: 'x' }).problem, /recipient/);
  assert.match(bodyHtml('<script>'), /&lt;script&gt;/);
  assert.match(today(new Date('2026-12-31T23:30:00Z')), /^01\.01\.2027$/);
});

test('the tools are registered under their names', () => {
  const { TOOLS } = require('../tools/index.js');
  assert.ok(TOOLS['sheets.createTable']); assert.ok(TOOLS['docs.createLetter']);
});

test('a letter with a contact person: name, phone and e-mail next to the address, date below', () => {
  const { html } = letterHtml({ sender: 'A B\nWeg 1\n10115 Berlin', recipient: ['Firma', 'Weg 2', '10117 Berlin'], place: 'Berlin', date: '08.12.2026', subject: 'S', body: 'x', contact: { name: 'Erika Beispiel', phone: '0170 1234567', email: 'erika@beispiel.de' } });
  assert.match(html, /<table[^>]*border:none/); assert.match(html, /Ansprechpartner: Erika Beispiel/); assert.match(html, /Telefon: 0170 1234567/); assert.match(html, /E-Mail: erika@beispiel\.de/);
  assert.ok(html.indexOf('E-Mail') < html.indexOf('Berlin, 08.12.2026'));
  assert.doesNotMatch(letterHtml({ sender: 'A', recipient: ['B', 'C'], subject: 'S', body: 'x' }).html, /<table/);
});

test('an existing letter is moved into the window without touching a word', () => {
  let at = 1;
  const par = (text) => { const el = { startIndex: at, endIndex: at + text.length + 1, paragraph: { elements: [{ textRun: { content: `${text}\n` } }] } }; at = el.endIndex; return el; };
  const doc = (...content) => ({ body: { content: [{ sectionBreak: {} }, ...content] } });
  const plain = doc(par('Max Muster · Weg 1 · 10115 Berlin'), par(''), par('Verlag GmbH'), par('Straße 2'), par('09111 Chemnitz'), par(''));
  const { requests } = fitRequests(plain);
  assert.equal(requests.filter((r) => r.insertText || r.replaceAllText).length, 0);
  assert.deepEqual(requests.filter((r) => r.deleteContentRange).map((r) => r.deleteContentRange.range), [{ startIndex: 35, endIndex: 36 }], 'only the empty line above the address goes');
  assert.equal(requests.filter((r) => r.updateTextStyle).length, 4);
  at = 1;
  const sender = par('Max Muster · Weg 1 · 10115 Berlin');
  const table = { startIndex: at, table: { tableRows: [{ tableCells: [{ content: [par('Verlag GmbH'), par('Straße 2'), par('09111 Chemnitz')] }, { content: [par('Telefon: 030')] }] }] } };
  assert.equal(fitRequests(doc(sender, table)).requests.filter((r) => r.updateTextStyle).length, 3, 'the contact on the right stays');
  assert.match(fitRequests(doc(par('Einkaufsliste'), par('Milch'))).problem, /kein Brief/);
  assert.match(fitRequests(doc(par('Max · Weg 1'), par(''))).problem, /keine Anschrift/);
});
