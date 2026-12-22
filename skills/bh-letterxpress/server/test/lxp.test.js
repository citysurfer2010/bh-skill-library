'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.BH_LETTERXPRESS_USER = 'u'; process.env.BH_LETTERXPRESS_KEY = 'geheim';
const lxp = require('../lib/lxp.js');
const { TOOLS, TOOL_NAMES } = require('../tools/index.js');
const win = require('../lib/window.js');
// words as pdftotext -bbox writes them, given in mm: [text, left, top, height]
const layout = (words) => win.setReader(async () => words.map(([t, x, y, h = 3.5]) => `<word xMin="${x * 72 / 25.4}" yMin="${y * 72 / 25.4}" xMax="${(x + 20) * 72 / 25.4}" yMax="${(y + h) * 72 / 25.4}">${t}</word>`).join('\n'));
const GOOD = [['Absender', 25, 46, 2.7], ['Erika', 25, 68], ['Musterstr.', 25, 72.2], ['10115', 25, 76.4], ['Datum', 160, 60], ['Betreff', 25, 100]];
layout(GOOD);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n').toString('base64');
const calls = [];
const answer = (fn) => lxp.setTransport(async (method, path, body) => { calls.push({ method, path, body }); return fn(method, path, body); });
const text = (r) => JSON.parse(r.content[0].text);

test('all tools are registered', () => {
  assert.deepEqual([...TOOL_NAMES].sort(), ['balance', 'cancel_job', 'check_letter', 'job', 'jobs', 'price', 'send_letter']);
});

test('check_letter uploads in test mode, reads the address and removes the test job', async () => {
  calls.length = 0;
  answer((m) => (m === 'POST' ? { status: 200, json: { status: 200, data: { id: 7, items: [{ address: 'Anna Muster, Weg 1, 10115 Berlin', pages: 2, amount: 0.81, vat: 0.15 }] } } } : { status: 200, json: { status: 200, message: 'deleted' } }));
  const r = text(await TOOLS.check_letter.handler({ pdfBase64: PDF, duplex: true }));
  assert.deepEqual(r, { address: 'Anna Muster, Weg 1, 10115 Berlin', pages: 2, price: 0.96 });
  assert.equal(calls[0].body.auth.mode, 'test'); assert.equal(calls[0].body.letter.specification.mode, 'duplex');
  assert.equal(calls[0].body.letter.base64_file_checksum, require('crypto').createHash('md5').update(PDF).digest('hex'));
  assert.deepEqual([calls[1].method, calls[1].path, calls[1].body.auth.mode], ['DELETE', 'printjobs/7', 'test']);
});

test('send_letter goes out live with the chosen options; wrong input is refused before any call', async () => {
  calls.length = 0;
  answer(() => ({ status: 200, json: { status: 200, data: { id: 9, status: 'queue', color: '1', mode: 'simplex', registered: 'r1', items: [{ address: 'A', pages: 1, amount: 3.5, vat: 0.67, status: 'queue' }] } } }));
  const r = text(await TOOLS.send_letter.handler({ pdfBase64: PDF, registered: 'einwurf', filename: 'Brief.pdf', dispatchDate: '2030-01-02' }));
  assert.equal(r.id, 9); assert.equal(r.letters[0].price, 4.17); assert.equal(r.sent, true);
  const { letter, auth } = calls[0].body;
  assert.equal(auth.mode, 'live'); assert.equal(letter.registered, 'r1'); assert.equal(letter.dispatch_date, '2030-01-02'); assert.equal(letter.specification.shipping, 'national');
  await assert.rejects(TOOLS.send_letter.handler({ pdfBase64: Buffer.from('hallo').toString('base64') }), /kein PDF/);
  await assert.rejects(TOOLS.send_letter.handler({ pdfBase64: PDF, registered: 'einwurf', international: true }), /nur innerhalb Deutschlands/);
  await assert.rejects(TOOLS.send_letter.handler({ pdfBase64: PDF, dispatchDate: '02.01.2030' }), /JJJJ-MM-TT/);
  assert.equal(calls.length, 1);
});

test('registered: the code zone of the window has to stay empty (Matti 22.12.2026), an ordinary letter is not measured', async () => {
  const OLD = [['Absender', 25, 58.2, 2.7], ['Erika', 25, 63.1], ['10115', 25, 71.7]];
  calls.length = 0;
  answer((m) => ({ status: 200, json: { status: 200, data: m === 'POST' ? { id: 7, items: [{ address: 'Erika', pages: 1, amount: 1, vat: 0 }] } : {} } }));
  layout(OLD);
  assert.match(text(await TOOLS.check_letter.handler({ pdfBase64: PDF, registered: 'einwurf' })).problem, /Code für das Einschreiben.*„Absender Erika“/);
  assert.equal(text(await TOOLS.check_letter.handler({ pdfBase64: PDF })).problem, undefined);
  calls.length = 0;
  await assert.rejects(TOOLS.send_letter.handler({ pdfBase64: PDF, registered: 'einwurf' }), /Nichts wurde gesendet/);
  assert.equal(calls.length, 0);
  layout([['Absender', 25, 46, 2.7]]); assert.match(await win.registeredProblem(''), /keine Anschrift/);
  layout([['Erika', 25, 68], ['Berlin', 25, 88.5]]); assert.match(await win.registeredProblem(''), /ragt unten/);
  layout(GOOD); assert.equal(await win.registeredProblem(''), '');
  win.setReader(async () => { throw new Error('Seite 1 ließ sich nicht lesen'); });
  await assert.rejects(TOOLS.send_letter.handler({ pdfBase64: PDF, registered: 'einwurf' }), /nicht lesen/);
  layout(GOOD);
});

test('price, balance, jobs, cancel; errors name LetterXpress but never the key', async () => {
  answer((m, path) => ({ status: 200, json: { status: 200, data: path === 'balance' ? { balance: 12.5, currency: 'EUR' } : path === 'price' ? { price: 0.96 } : { printjobs: [{ id: 1, status: 'done', color: '4', items: [{ address: 'X', pages: 1, amount: 1, vat: 0.19, tracking_code: 'RC1', tracking_status: 'Zugestellt' }] }] } } }));
  assert.equal(text(await TOOLS.balance.handler({})).balance, 12.5);
  assert.equal(text(await TOOLS.price.handler({ pages: 1 })).price, 0.96);
  const [j] = text(await TOOLS.jobs.handler({ filter: 'done' }));
  assert.equal(j.color, 'Farbe'); assert.equal(j.letters[0].tracking, 'RC1');
  await assert.rejects(TOOLS.jobs.handler({ filter: 'alles' }), /filter/);
  await assert.rejects(TOOLS.price.handler({ pages: 0 }), /pages/);
  answer(() => ({ status: 401, json: { message: 'Unauthorized.' } }));
  await assert.rejects(TOOLS.cancel_job.handler({ id: 3 }), (e) => /LetterXpress 401: Unauthorized/.test(e.message) && !/geheim/.test(e.message));
  delete process.env.BH_LETTERXPRESS_KEY; assert.equal(lxp.hasKey(), false); process.env.BH_LETTERXPRESS_KEY = 'geheim';
});
