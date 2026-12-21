'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { fileText, kindOf, pageLabels } = require('../lib/file-text.js');

function zip(files) {
  const local = []; const dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name); const d = zlib.deflateRawSync(Buffer.from(text));
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, ...dir, end]);
}

test('Word: paragraphs and entities', async () => {
  const r = await fileText(zip({ 'word/document.xml': '<w:p><w:r><w:t>Größe &amp; Höhe</w:t></w:r></w:p><w:p><w:t>Zwei</w:t></w:p>' }), { name: 'Brief.DOCX' });
  assert.equal(r.text, 'Größe & Höhe\nZwei');
});
test('Excel: shared strings, numbers, empty cells', async () => {
  const r = await fileText(zip({ 'xl/sharedStrings.xml': '<sst><si><t>Summe</t></si></sst>', 'xl/worksheets/sheet1.xml': '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"/><c r="C1"><v>12.5</v></c></row>' }), { name: 'a.xlsx' });
  assert.equal(r.text, 'Blatt 1:\nSumme\t\t12.5');
});
test('text loses control characters, unknown and broken files name the reason', async () => {
  assert.equal((await fileText(Buffer.from('a\u0000b'), { name: 'x.txt' })).text, 'ab');
  await assert.rejects(fileText(Buffer.from('x'), { name: 'x.exe' }), /nicht unterstützt/);
  await assert.rejects(fileText(Buffer.from('kein Zip'), { name: 'x.docx' }), /beschädigt/);
});
test('kind by name or type', () => {
  assert.equal(kindOf('Rechnung.PDF'), 'pdf'); assert.equal(kindOf('x', 'application/pdf'), 'pdf');
  assert.equal(kindOf('scan.jpeg'), 'image'); assert.equal(kindOf('film.mp4', 'video/mp4'), null);
});

test('PDF pages get „Seite N:“ when there is more than one', () => {
  assert.equal(pageLabels('Rechnung 1\fRechnung 2\f'), 'Seite 1:\nRechnung 1\n\nSeite 2:\nRechnung 2');
  assert.equal(pageLabels('Nur eine Seite\f'), 'Nur eine Seite\f');
});
