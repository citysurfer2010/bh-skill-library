'use strict';
/**
 * Regression 21.12.2026: on a server with one CPU tesseract ran out of time on single pages of a long scan and the rest was lost.
 * Now: the same page again at a lower resolution; when that fails too only this page is unread. Tools faked.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ocr = require('../lib/pdf-ocr.js');

const real = ocr.run;
let digital = ''; let slow = {}; let calls = []; let page = 0; let dpi = '';
const late = () => Object.assign(new Error('tesseract timeout'), { timeout: true });
ocr.run = async (bin, args, _input, seconds) => {
  if (bin === 'pdftotext') return Buffer.from(digital);
  if (bin === 'pdftoppm') { page = Number(args[1]); dpi = args[args.indexOf('-r') + 1]; return Buffer.from('ppm'); }
  calls.push([page, dpi, seconds]);
  if (slow[page]?.includes(dpi)) throw late();
  return Buffer.from(`Blatt ${page}`);
};
const { fileText } = require('../lib/file-text.js');
const tool = require('../tools/files/text.js');
const reset = (pages, what) => { digital = '\f'.repeat(pages); slow = what; calls = []; };

test('a page that is too slow at 200 dpi is read at 120 dpi; both attempts fit into one gateway call', async () => {
  reset(2, { 1: ['200'] });
  const r = await fileText(Buffer.from('x'), { name: 'a.pdf' });
  assert.match(r.text, /Seite 1:\nBlatt 1\n\nSeite 2:\nBlatt 2/); assert.equal(r.unread, undefined);
  assert.deepEqual(calls.slice(0, 2).map((c) => c.slice(0, 2)), [[1, '200'], [1, '120']]);
  assert.ok(12 + calls[0][2] + 8 + calls[1][2] + 2 * 5 < 110);
});

test('both attempts fail: only that page is unread, the next call goes on behind it', async () => {
  reset(3, { 1: ['200', '120'] });
  const r = JSON.parse((await tool.handler({ name: 'a.pdf', base64: 'eA==', format: 'json' })).content[0].text);
  assert.deepEqual(r.unread, [1]); assert.match(r.text, /^Seite 1:\n\[Seite nicht gelesen\]/);
  assert.equal(r.nextPage, null); assert.match(r.text, /Seite 2:\nBlatt 2\n\nSeite 3:\nBlatt 3$/);
});

test('a slow page in the middle of a call starts the next one, where it has the whole time', async () => {
  reset(3, { 2: ['200', '120'] });
  const a = await fileText(Buffer.from('x'), { name: 'a.pdf' });
  assert.deepEqual([a.nextPage, a.unread], [2, undefined]);
  const b = await fileText(Buffer.from('x'), { name: 'a.pdf', fromPage: 2 });
  assert.deepEqual(b.unread, [2]);
});

test('`timeout` ending a tool counts as a timeout', async () => {
  await assert.rejects(real('sleep', ['5'], Buffer.alloc(0), 1, 'probe'), (e) => e.timeout === true);
});
