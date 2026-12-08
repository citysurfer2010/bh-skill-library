'use strict';
/** Photos as PDF: straightened and cut, real size for cards, shown on a card, saved to Drive only after yes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const store = require('../lib/store');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');
const uploads = require('../lib/uploads');
const photoPdf = require('../lib/photo-pdf');
const { getDb } = require('../lib/db');

const ME = 'anna@beispiel.de';
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const settled = async (id) => { for (let i = 0; i < 400 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };

// A blue card, 8 degrees turned, on a grey table; its corners are known exactly.
const W = 1600; const H = 1200; const CW = 856; const CH = 540; const ANGLE = 8;
const rad = (ANGLE * Math.PI) / 180;
const CORNERS = [[-CW / 2, -CH / 2], [CW / 2, -CH / 2], [CW / 2, CH / 2], [-CW / 2, CH / 2]].map(([x, y]) => [Math.round((800 + x * Math.cos(rad) - y * Math.sin(rad)) / W * 1000), Math.round((600 + x * Math.sin(rad) + y * Math.cos(rad)) / H * 1000)]);
const cardPhoto = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#777777"/><rect x="${800 - CW / 2}" y="${600 - CH / 2}" width="${CW}" height="${CH}" fill="#1e40af" transform="rotate(${ANGLE} 800 600)"/></svg>`)).jpeg({ quality: 90 }).toBuffer();
const found = (turn = 0) => JSON.stringify({ found: true, corners: CORNERS, turn });

test('location: JSON from the model is checked, anything odd means the whole photo', () => {
  const v = photoPdf.parseLocation('```json\n{"found": true, "corners": [[10,20],[900,30],[905,800],[5,790]], "turn": 90}\n```');
  assert.deepEqual(v.corners[0], [0.01, 0.02]); assert.equal(v.turn, 90); assert.equal(v.found, true);
  assert.equal(photoPdf.parseLocation('kein JSON'), null);
  assert.equal(photoPdf.parseLocation('{"found": true, "corners": [[1,2]], "turn": 45}').found, false);
  assert.equal(photoPdf.parseLocation('{"found": true, "corners": [[1,2]], "turn": 45}').turn, 0);
  assert.equal(photoPdf.cutBox([[0, 0], [0.05, 0], [0.05, 0.05], [0, 0.05]], 1000, 1000), null, 'a tiny box is not trusted');
});

test('a turned card comes out straight, cut to its edge, in card format', async () => {
  const out = await photoPdf.prepare(await cardPhoto(), 'id-card', photoPdf.parseLocation(found()));
  assert.ok(Math.abs(out.width / out.height - 85.6 / 54) < 0.12, `aspect ${out.width / out.height}`);
  const [r, g, b] = (await sharp(out.jpeg).stats()).channels.map((c) => c.mean);
  assert.ok(b > 140 && r < 70 && g < 100, `mostly card blue, got ${[r, g, b]}`);
  const upright = await photoPdf.prepare(await cardPhoto(), 'id-card', photoPdf.parseLocation(found(90)));
  assert.ok(upright.height > upright.width, 'turn 90 turns the card');
  const whole = await photoPdf.prepare(await cardPhoto(), 'photo', photoPdf.parseLocation(found()));
  assert.equal(whole.cut, false);
});

test('PDF: two cards at real size on one A4 page, a wide paper gets a landscape page', async () => {
  const card = await photoPdf.prepare(await cardPhoto(), 'id-card', photoPdf.parseLocation(found()));
  const doc = await PDFDocument.load(await photoPdf.build([card, card], 'id-card'));
  assert.equal(doc.getPageCount(), 1);
  const { width, height } = doc.getPage(0).getSize(); assert.equal(Math.round(width), 595); assert.equal(Math.round(height), 842);
  const wide = await photoPdf.prepare(await cardPhoto(), 'photo', null);
  const paper = await PDFDocument.load(await photoPdf.build([wide], 'document'));
  assert.ok(paper.getPage(0).getSize().width > paper.getPage(0).getSize().height);
});

test('upload keeps the photo for a week, upright and compressed; the model sees its Foto-Id', async () => {
  llm.setStream(async () => ({ content: 'Personalausweis', toolCalls: [] }));
  gateway.setRpc(async () => ({ tools: [] }));
  const chat = store.createChat(ME);
  const raw = await sharp(await cardPhoto()).resize(3200).jpeg({ quality: 98 }).toBuffer();
  const up = await uploads.add(chat, ME, 'ausweis.jpg', raw);
  const [kept] = store.photosOf(chat.id, [up.id]);
  assert.ok(kept.data.length < raw.length, 'stored smaller than sent');
  assert.equal((await sharp(kept.data).metadata()).width, 2400);
  store.attachUploads(store.addMessage(chat.id, { role: 'user', content: 'Mach ein PDF' }), [up]);
  assert.match(store.activeMessages(chat.id).at(-1).content, new RegExp(`Foto-Id ${up.id}`));
  assert.deepEqual(store.photosOf(store.createChat('fremd@beispiel.de').id, [up.id]), [null], 'other chats do not see it');
  getDb().prepare('UPDATE uploads SET created_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', up.id);
  await uploads.add(chat, ME, 'neu.jpg', await cardPhoto());
  assert.deepEqual(store.photosOf(chat.id, [up.id]), [null], 'after 7 days the image is gone');
  assert.match(store.activeMessages(chat.id).at(-1).content, /Personalausweis/, 'the text stays');
});

test('photos_pdf: card with pages first, Drive only after yes, with the name the person typed', async () => {
  const chat = store.createChat(ME);
  llm.setStream(async () => ({ content: 'Text', toolCalls: [] }));
  const front = await uploads.add(chat, ME, 'vorne.jpg', await cardPhoto());
  const back = await uploads.add(chat, ME, 'hinten.jpg', await cardPhoto());
  const saved = [];
  gateway.setRpc(async (e, m, p) => (m === 'tools/list' ? { tools: [] } : (saved.push(p), { content: [{ type: 'text', text: '{"id":"drive1"}' }] })));
  const replies = [{ calls: [call('c1', 'photos_pdf', { photos: [front.id, back.id], kind: 'id-card', name: 'Ausweis Anna' })] }, { content: 'Gespeichert.' }];
  llm.setStream(async ({ messages }) => {
    const vision = Array.isArray(messages[0].content);
    if (vision) return { content: found(), toolCalls: [] };
    const r = replies.shift() || { content: 'Fertig' }; return { content: r.content || '', toolCalls: r.calls || [] };
  });
  await agent.sendMessage(chat, ME, 'Ausweis als PDF', []);
  await settled(chat.id);
  const [card] = store.cardsOf(chat.id).filter((c) => c.status === 'pending');
  assert.equal(card.tool, 'zottel_photos_pdf'); assert.equal(card.args.name, 'Ausweis Anna.pdf'); assert.equal(card.args.pages, 1); assert.equal(card.args.cut, 2);
  assert.deepEqual(card.files.map((f) => f.mime), ['application/pdf', 'image/jpeg', 'image/jpeg']);
  assert.equal(saved.length, 0, 'nothing in Drive before yes');

  const t = await startApp();
  try {
    const pdf = card.files[0];
    const own = await t.call(`/api/cards/${card.id}/files/${card.files[1].id}`, { as: ME });
    assert.equal(own.status, 200); assert.equal(own.headers.get('content-type'), 'image/jpeg');
    assert.equal((await t.call(`/api/cards/${card.id}/files/${pdf.id}`, { as: 'fremd@beispiel.de' })).status, 404);
    assert.equal((await t.call(`/api/cards/${card.id}/files/${pdf.id}`)).status, 401);
    assert.equal((await t.call(`/api/cards/${card.id}/files/nix`, { as: ME })).status, 404);
  } finally { await t.close(); }

  await agent.decide(card, ME, 'once', { name: 'Personalausweis Anna Muster' });
  await settled(chat.id);
  assert.equal(saved.length, 1); const up = saved[0];
  assert.equal(up.name, 'google_drive_upload_file'); assert.equal(up.arguments.fileName, 'Personalausweis Anna Muster.pdf');
  assert.equal(up.arguments.contentEncoding, 'base64'); assert.equal(Buffer.from(up.arguments.content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(store.cardFiles(card.id), [], 'files are gone after the answer');
  assert.equal(store.cardById(card.id).status, 'done');
});

test('photos_pdf: unknown photos, look-only mode and a wrong kind are answered, no card', async () => {
  const chat = store.createChat(ME);
  const replies = [{ calls: [call('a', 'photos_pdf', { photos: ['gibtsnicht'], kind: 'document', name: 'x' })] }, { content: 'ok' }];
  const seen = [];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift() || { content: 'Fertig' }; return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(chat, ME, 'PDF bitte', []); await settled(chat.id);
  assert.match(seen.at(-1).content, /gibt es in diesem Gespräch nicht/);
  store.setMode(chat.id, 'look');
  replies.push({ calls: [call('b', 'photos_pdf', { photos: ['x'], kind: 'document', name: 'x' })] }, { content: 'ok' });
  await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'nochmal', []); await settled(chat.id);
  assert.match(seen.at(-1).content, /Nur schauen/);
  await assert.rejects(photoPdf.make([{ data: Buffer.from('x') }], 'quer'), /kind muss/);
  assert.equal(store.cardsOf(chat.id).length, 0);
});
