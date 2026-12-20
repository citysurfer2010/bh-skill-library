'use strict';
/** Letters by post: checked without sending, shown with address and price, sent only after the click. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const { PDFDocument } = require('pdf-lib');
const store = require('../lib/store');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');
const wordAnswer = require('../lib/word-answer');

const ME = `brief-${Date.now().toString(36)}@beispiel.de`;
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const settled = async (id) => { for (let i = 0; i < 400 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };
async function pdf(pages) { const d = await PDFDocument.create(); for (let i = 0; i < pages; i++) d.addPage(); return Buffer.from(await d.save()); }

function gatewayWith({ address = 'Erika Mustermann, Teststraße 5, 10827 Berlin', balance = 20 } = {}, calls = []) {
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: [{ name: 'letterxpress_send_letter', inputSchema: {} }] };
    calls.push([p.name, p.arguments]);
    const text = { google_drive_pdfBytes: async () => JSON.stringify({ filename: 'Brief Klein.pdf', base64: (await pdf(2)).toString('base64') }), letterxpress_check_letter: async () => JSON.stringify({ address, pages: 2, price: 0.96 }), letterxpress_price: async () => JSON.stringify({ price: p.arguments.registered === 'einwurf' ? 5.06 : 1.11 }), letterxpress_balance: async () => JSON.stringify({ balance }), letterxpress_send_letter: async () => JSON.stringify({ sent: true, id: 77, status: 'queue' }) }[p.name];
    return { content: [{ type: 'text', text: text ? await text() : 'ok' }] };
  });
  return calls;
}
function script(...replies) { llm.setStream(async ({ messages }) => { const r = replies.shift() || { content: 'Fertig' }; return { content: r.content || '', toolCalls: r.calls || [], seen: messages }; }); }

test('post_letter: checked and priced, card first, "ja" does not send, the click does', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME);
  script({ calls: [call('p1', 'post_letter', { driveFileId: '1abcdefghijkl', registered: 'einwurf', duplex: true })] }, { content: 'Liegt bereit.' });
  await agent.sendMessage(chat, ME, 'Schick den Brief per Einschreiben', []); await settled(chat.id);
  const [card] = store.cardsOf(chat.id).filter((c) => c.status === 'pending');
  assert.equal(card.tool, 'zottel_post_letter');
  assert.equal(card.args.address, 'Erika Mustermann, Teststraße 5, 10827 Berlin'); assert.equal(card.args.pages, 2); assert.equal(card.args.price, 5.06); assert.equal(card.args.shipping, 'Einschreiben Einwurf');
  assert.deepEqual(card.files.map((f) => f.mime), ['application/pdf']);
  assert.ok(!calls.some(([n]) => n === 'letterxpress_send_letter'), 'nothing sent yet');
  assert.equal((await wordAnswer.answer(store.chatOf(ME, chat.id), ME, 'ja', {}, agent)).status, 409);
  await agent.decide(card, ME, 'always', null); await settled(chat.id);
  assert.equal(store.isTrusted(ME, 'zottel_post_letter'), false, 'never always allowed');
  const [, sent] = calls.find(([n]) => n === 'letterxpress_send_letter');
  assert.equal(sent.registered, 'einwurf'); assert.equal(sent.duplex, true); assert.equal(sent.filename, 'Brief Klein.pdf');
  assert.equal(Buffer.from(sent.pdfBase64, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.equal(store.cardById(card.id).status, 'done'); assert.deepEqual(store.cardFiles(card.id), []);
});

test('post_letter: no address found, too little credit, wrong options and direct calls are handled', async () => {
  gatewayWith({ address: null });
  const chat = store.createChat(ME); const seen = [];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); return seen.length === 1 ? { content: '', toolCalls: [call('a', 'post_letter', { driveFileId: '1abcdefghijkl' })] } : { content: 'ok', toolCalls: [] }; });
  await agent.sendMessage(chat, ME, 'per Post bitte', []); await settled(chat.id);
  assert.match(seen.at(-1).content, /keine Anschrift im Adressfeld/);
  assert.equal(store.cardsOf(chat.id).length, 0);
  // Read from the wrong place: subject and salutation instead of an address (live 08.12.2026).
  gatewayWith({ address: 'Test Adressfeld, Sehr geehrte Damen und Herren,' });
  const wrong = store.createChat(ME); seen.length = 0;
  await agent.sendMessage(wrong, ME, 'per Post bitte', []); await settled(wrong.id);
  assert.match(seen.at(-1).content, /gelesen wurde dort „Test Adressfeld/);
  assert.equal(store.cardsOf(wrong.id).length, 0);

  gatewayWith({ balance: 0 });
  const poor = store.createChat(ME);
  script({ calls: [call('b', 'post_letter', { driveFileId: '1abcdefghijkl' })] }, { content: 'ok' });
  await agent.sendMessage(poor, ME, 'per Post', []); await settled(poor.id);
  assert.match(store.cardsOf(poor.id)[0].hint, /Guthaben reicht nicht \(0,00 €\)/);

  const other = store.createChat(ME); const seen2 = [];
  const replies = [{ calls: [call('c', 'post_letter', { driveFileId: 'x', registered: 'kurier' })] }, { calls: [{ id: 'd', type: 'function', function: { name: 'use_tool', arguments: JSON.stringify({ name: 'letterxpress_send_letter', arguments: { pdfBase64: 'x' } }) } }] }, { content: 'ok' }];
  llm.setStream(async ({ messages }) => { seen2.push(messages.at(-1)); const r = replies.shift(); return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(other, ME, 'los', []); await settled(other.id);
  assert.match(seen2[1].content, /registered muss/); assert.match(seen2[2].content, /nur mit post_letter/);
  assert.equal(store.cardsOf(other.id).length, 0);
});

test('the sender line read from the window is not part of the recipient', () => {
  const { recipientOf } = require('../lib/letter-post');
  assert.equal(recipientOf('Max Muster · Musterweg 1 · 10115 Berlin, , Erika Mustermann, Teststraße 5, 10827 Berlin'), 'Erika Mustermann, Teststraße 5, 10827 Berlin');
  assert.equal(recipientOf('Erika Mustermann, Teststraße 5, 10827 Berlin'), 'Erika Mustermann, Teststraße 5, 10827 Berlin');
  assert.equal(recipientOf('Max Muster · Musterweg 1 · 10115 Berlin'), '', 'only the sender: no recipient');
});

test('policy: balance, price and jobs are reading; cancelling a letter needs a card', () => {
  const { isSafe } = require('../lib/tool-policy');
  for (const n of ['letterxpress_balance', 'letterxpress_price', 'letterxpress_jobs', 'letterxpress_job']) assert.equal(isSafe(n), true, n);
  for (const n of ['letterxpress_cancel_job', 'letterxpress_send_letter', 'letterxpress_check_letter']) assert.equal(isSafe(n), false, n);
});
