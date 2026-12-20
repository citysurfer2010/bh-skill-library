'use strict';
/**
 * 15.12.2026: an invoice from Gmail into the property folder. Regression: the model wrote its tool call as text in the
 * last round (shown to the person), put find_tools into a batch four times and browsed seven "2026" folders.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./helpers');
const store = require('../lib/store');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');
const events = require('../lib/events');
const markup = require('../lib/tool-markup');
const places = require('../lib/drive-places');
const propertyFolder = require('../lib/property-folder');
const { editable } = require('../lib/card-action');

const ME = `ablage-${Date.now().toString(36)}@beispiel.de`;
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const settled = async (id) => { for (let i = 0; i < 400 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };
const DSML = '<｜DSML｜ calls>\n<｜DSML｜ invoke name="use_tool">\n<｜DSML｜ parameter name="calls" string="false">[{"name": "google_drive_search", "arguments": {"query": "2026"}}]</｜DSML｜ parameter>\n</｜DSML｜ invoke>\n</｜DSML｜ calls>';

const D = 'application/vnd.google-apps.folder';
const dir = (id, name) => ({ id, name, mimeType: D });
const TREE = {
  ROOT: [dir('P1', '10999, Berlin, Musterstraße 1, WE 05'), dir('P2', '10999, Berlin, Musterstraße 1, WE 06'), dir('P3', '12345, Musterstadt, Beispielweg 3A, WE 99'), dir('V', '#_Vorlage')],
  P3: [dir('P3-07', '07_Buchhaltung'), dir('P3-06', '06_Vermietung'), dir('P3-09', '09_Sonstiges')],
  'P3-07': [dir('P3-R', '01_Rechnungen'), dir('P3-K', '02_Kontoauszüge')],
  'P3-R': [dir('P3-R26', '2026')],
  'P3-06': [dir('P3-Z1', '01_Zimmer 1'), dir('P3-T0', '#YYMMTT_Mieter')],
  'P3-Z1': [dir('P3-T1', '250501_Beispiel, Erika')],
  P1: [dir('P1-07', '07_Buchhaltung')], 'P1-07': [dir('P1-R', '01_Rechnungen')],
};
function drive(extra = {}, calls = []) {
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: [{ name: 'google_drive_search', inputSchema: {} }, { name: 'google_gmail_saveToDrive', inputSchema: {} }] };
    calls.push([p.name, p.arguments]);
    if (p.name === 'google_drive_list_folder') return { content: [{ type: 'text', text: JSON.stringify({ files: TREE[p.arguments.folderId] || [] }) }] };
    const text = extra[p.name]?.(p.arguments) ?? 'ok';
    return { content: [{ type: 'text', text }] };
  });
  return calls;
}
function script(...replies) {
  llm.setStream(async ({ onText }) => { const r = replies.shift() || { content: 'Fertig' }; for (const piece of (r.content || '').match(/[\s\S]{1,7}/g) || []) onText?.(piece); return { content: r.content || '', toolCalls: r.calls || [] }; });
}
fs.writeFileSync(places.FILE(), JSON.stringify([{ id: 'ROOT', label: 'Wohnungen', users: [ME] }, { id: 'ROOT', label: 'fremd', users: ['jemand@beispiel.de'] }]));

test('markup: found, cut off and turned back into a real call', () => {
  assert.equal(markup.has(DSML), true); assert.equal(markup.has('Preis < 5 € und a<b'), false);
  assert.equal(markup.before(`Ich schaue nach.\n${DSML}`), 'Ich schaue nach.');
  const [c] = markup.calls(DSML);
  assert.equal(c.function.name, 'use_tool');
  assert.deepEqual(JSON.parse(c.function.arguments), { calls: [{ name: 'google_drive_search', arguments: { query: '2026' } }] });
  const out = []; const g = markup.streamGuard((t) => out.push(t));
  for (const piece of `Gleich.${DSML}`.match(/[\s\S]{1,5}/g)) g.push(piece);
  g.finish(); assert.equal(out.join(''), 'Gleich.');
  const plain = []; const h = markup.streamGuard((t) => plain.push(t)); for (const p of ['1 <', ' 2 und', ' fertig']) h.push(p); h.finish();
  assert.equal(plain.join(''), '1 < 2 und fertig');
});

test('regression: tool call as text in the last round is never shown, a real answer comes instead', async () => {
  drive(); const chat = store.createChat(ME); const shown = [];
  const off = events.subscribe(chat.id, (e) => { if (e.type === 'text') shown.push(e.text); });
  const busy = Array.from({ length: agent.MAX_ROUNDS - 1 }, (_, i) => ({ calls: [call(`b${i}`, 'use_tool', { name: 'google_drive_search', arguments: { query: `x${i}` } })] }));
  script(...busy, { content: DSML }, { content: 'Ich habe den Ordner noch nicht gefunden.' });
  await agent.sendMessage(chat, ME, 'Leg die Rechnung ab'); off?.();
  const last = store.visibleMessages(chat.id).at(-1).content;
  assert.doesNotMatch(last, /DSML|invoke/); assert.match(last, /noch nicht gefunden/);
  assert.doesNotMatch(shown.join(''), /DSML|invoke/);
});

test('a tool call written as text in a normal round still runs', async () => {
  const calls = drive(); const chat = store.createChat(ME);
  script({ content: DSML }, { content: 'Gefunden.' });
  await agent.sendMessage(chat, ME, 'Such 2026');
  assert.deepEqual(calls.filter(([n]) => n === 'google_drive_search'), [['google_drive_search', { query: '2026' }]]);
  assert.equal(store.visibleMessages(chat.id).at(-1).content, 'Gefunden.');
});

test('regression: find_tools and property_folder inside a batch run instead of "Unbekanntes Werkzeug"', async () => {
  drive(); const chat = store.createChat(ME);
  script({ calls: [call('1', 'use_tool', { calls: [{ name: 'find_tools', arguments: { query: 'drive' } }, { name: 'property_folder', arguments: { property: 'Beispielweg 3A, WE 99a', kind: 'rechnung' } }] })] }, { content: 'ok' });
  await agent.sendMessage(chat, ME, 'Wo kommt das hin?');
  const result = store.activeMessages(chat.id).find((m) => m.role === 'tool').content;
  assert.doesNotMatch(result, /Unbekanntes Werkzeug/); assert.match(result, /## find_tools\n\[/); assert.match(result, /folderId: P3-R\b/);
});

test('property_folder: right flat by street and WE, year folder, kinds, tenants, unclear and unknown', async () => {
  drive();
  const r = await propertyFolder.find(ME, { property: 'Beispielweg 3a, WE99a 5. OG, 12345 Musterstadt', kind: 'rechnung', year: '2026' });
  assert.match(r, /Immobilie: 12345, Musterstadt, Beispielweg 3A, WE 99\nAblage \(Rechnungen[^)]*\): 12345, Musterstadt, Beispielweg 3A, WE 99 \/ 07_Buchhaltung \/ 01_Rechnungen \/ 2026\nfolderId: P3-R26\nJahresordner 2026 genommen/);
  assert.match(await propertyFolder.find(ME, { property: 'Musterstr. 1 WE 05', kind: 'rechnung', year: '2026' }), /folderId: P1-R\nKein Jahresordner 2026/);
  assert.match(await propertyFolder.find(ME, { property: 'Musterstraße 1', kind: 'rechnung' }), /Mehrere Immobilien passen.*WE 05.*WE 06/);
  assert.match(await propertyFolder.find(ME, { property: 'Irgendwo 9', kind: 'rechnung' }), /Keine Immobilie passt.*Musterstraße 1, WE 05/);
  assert.doesNotMatch(await propertyFolder.find(ME, { property: 'Irgendwo 9', kind: 'rechnung' }), /#_Vorlage/);
  assert.match(await propertyFolder.find(ME, { property: 'Beispielweg 3A WE 99', kind: 'vertrag' }), /09_Sonstiges\nfolderId: P3-09/);
  assert.match(await propertyFolder.find(ME, { property: 'Beispielweg 3A WE 99', kind: 'mieter', tenant: 'Erika Beispiel' }), /06_Vermietung \/ 01_Zimmer 1 \/ 250501_Beispiel, Erika\nfolderId: P3-T1/);
  assert.match(await propertyFolder.find(ME, { property: 'x', kind: 'quatsch' }), /kind muss/);
  assert.match(await propertyFolder.find('fremd@beispiel.de', { property: 'Musterstraße 1', kind: 'rechnung' }), /keine Immobilienordner hinterlegt/);
});

test('file_attachment: card shows mail, folder and name, ids stay hidden, only the name can change, click saves', async () => {
  const check = { attachment: 'R-4711.pdf', subject: 'Rechnung 4711', from: 'Beispiel GmbH', folderId: 'P3-R26', folder: 'Wohnung / 07_Buchhaltung / 01_Rechnungen / 2026', fileName: '261106_Beispiel GmbH_Rechnung 4711.pdf', exists: true };
  const calls = drive({ google_gmail_saveToDrive: (a) => (a.check ? JSON.stringify(check) : `Gespeichert: ${a.fileName}\nLink: https://drive.google.com/file/d/NEU`) });
  const chat = store.createChat(ME);
  script({ calls: [call('f1', 'file_attachment', { messageId: 'm1', filename: 'R-4711', folderId: 'P3-R26', fileName: '261106_Beispiel GmbH_Rechnung 4711' })] }, { content: 'Abgelegt.' });
  await agent.sendMessage(chat, ME, 'Leg die Rechnung ab');
  const [card] = store.cardsOf(chat.id);
  assert.equal(card.tool, 'zottel_file_attachment'); assert.equal(card.status, 'pending');
  assert.equal(card.args.folder, check.folder); assert.equal(card.args._folderId, 'P3-R26'); assert.match(card.hint, /gibt es im Ordner schon[\s\S]*Name ändern/);
  assert.equal(calls.filter(([n, a]) => n === 'google_gmail_saveToDrive' && !a.check).length, 0);
  assert.equal(editable(card, { _folderId: 'ANDERS', folder: 'x' }), null);
  assert.deepEqual(editable(card, { name: ' 261106_Neu.pdf ' }), { name: '261106_Neu.pdf' });
  await agent.decide(card, ME, 'once', { name: '261106_Neu.pdf', _folderId: 'ANDERS' }); await settled(chat.id);
  const saved = calls.filter(([n, a]) => n === 'google_gmail_saveToDrive' && !a.check);
  assert.deepEqual(saved, [['google_gmail_saveToDrive', { messageId: 'm1', filename: 'R-4711.pdf', folderId: 'P3-R26', fileName: '261106_Neu.pdf' }]]);
  assert.equal(store.cardById(card.id).status, 'done');
});

test('regression: own tools sent through use_tool or alone in calls still become the card; find_tools finds them', async () => {
  const check = { attachment: 'R-4711.pdf', subject: 'S', from: 'F', folderId: 'P3-R', folder: 'W / 01_Rechnungen', fileName: 'x.pdf', exists: false };
  drive({ google_gmail_saveToDrive: () => JSON.stringify(check) });
  const args = { messageId: 'm1', folderId: 'P3-R', fileName: 'x' };
  for (const c of [call('u1', 'use_tool', { name: 'file_attachment', arguments: args }), call('u2', 'use_tool', { calls: [{ name: 'file_attachment', arguments: args }] })]) {
    const chat = store.createChat(ME); script({ calls: [c] }, { content: 'ok' });
    await agent.sendMessage(chat, ME, 'ablegen');
    assert.equal(store.cardsOf(chat.id)[0]?.tool, 'zottel_file_attachment', c.id);
  }
  const chat = store.createChat(ME); script({ calls: [call('u3', 'use_tool', { calls: [{ name: 'file_attachment', arguments: args }, { name: 'google_drive_search', arguments: { query: 'x' } }] })] }, { content: 'ok' });
  await agent.sendMessage(chat, ME, 'ablegen');
  assert.match(store.activeMessages(chat.id).find((m) => m.role === 'tool').content, /eigenes Werkzeug: direkt als file_attachment/);
  const viaName = store.createChat(ME); script({ calls: [call('u4', 'use_tool', { name: 'property_folder', arguments: { property: 'Beispielweg 3A WE 99', kind: 'rechnung' } })] }, { content: 'ok' });
  await agent.sendMessage(viaName, ME, 'wohin?');
  assert.match(store.activeMessages(viaName.id).find((m) => m.role === 'tool').content, /folderId: P3-R\b/);
  const { findTools } = require('../lib/agent-tools');
  assert.match(await findTools(ME, 'Anhang ablegen Ordner'), /"name":"file_attachment"/);
  assert.match(await findTools(ME, 'Immobilie Ordner'), /"name":"property_folder"/);
});

test('file_attachment: problems come back as text, the service is not callable directly, look mode only looks', async () => {
  drive({ google_gmail_saveToDrive: () => 'Fehler: Kein Anhang mit diesem Namen. Vorhanden: a.pdf' });
  const chat = store.createChat(ME);
  script({ calls: [call('f1', 'file_attachment', { messageId: 'm1', folderId: 'P3-R', fileName: 'x' }), call('f2', 'use_tool', { name: 'google_gmail_saveToDrive', arguments: { messageId: 'm1', folderId: 'P3-R' } })] }, { content: 'ok' });
  await agent.sendMessage(chat, ME, 'ablegen');
  const results = store.activeMessages(chat.id).filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(results[0], /Kein Anhang mit diesem Namen/); assert.match(results[1], /geht mit file_attachment/);
  assert.equal(store.cardsOf(chat.id).length, 0);
  const look = store.createChat(ME); store.setMode?.(look.id, 'look');
  if (store.setMode) { script({ calls: [call('f3', 'file_attachment', { messageId: 'm1', folderId: 'P3-R', fileName: 'x' })] }, { content: 'ok' }); await agent.sendMessage(store.chatOf(ME, look.id), ME, 'ablegen'); assert.equal(store.cardsOf(look.id).length, 0); }
});

test('prompt: filing rule names the property of the document, not the postal address', () => {
  const { systemPrompt } = require('../lib/prompt');
  assert.match(systemPrompt(ME, { kind: 'chat', mode: 'do' }), /Leistungsort[\s\S]*property_folder[\s\S]*file_attachment/);
  assert.ok(path.isAbsolute(places.FILE()));
});

test('regression 18.12.2026: two mails in one batch become two cards, reads stay, every call has its result', async () => {

  const mail = (to) => ({ name: 'google_gmail_send', arguments: { to, subject: 'S', body: 'Hallo' } });
  gateway.setRpc(async (email, method) => (method === 'tools/list' ? { tools: [{ name: 'google_gmail_send', inputSchema: {} }, { name: 'google_drive_search', inputSchema: {} }] } : { content: [{ type: 'text', text: 'ok' }] }));
  const me = `${ME}.x`; const own = store.createChat(me);
  script({ calls: [call('b1', 'use_tool', { calls: [{ name: 'google_drive_search', arguments: { query: 'x' } }, mail('a@beispiel.de'), mail('b@beispiel.de')] })] }, { content: 'ok' });
  await agent.sendMessage(own, me, 'zwei Anliegen');
  const cards = store.cardsOf(own.id); assert.deepEqual(cards.map((c) => c.args.to), ['a@beispiel.de', 'b@beispiel.de']);
  assert.ok(cards.every((c) => c.status === 'pending'));
  for (const c of cards) await agent.decide(store.cardById(c.id), me, 'reject');
  await settled(own.id);
  const all = store.activeMessages(own.id); const asked = all.flatMap((m) => (m.tool_calls || []).map((t) => t.id)); const answered = all.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
  assert.equal(new Set(asked).size, 3); assert.deepEqual([...asked].sort(), [...answered].sort());

});

test('regression 18.12.2026: the draft check knows the attachments', async () => {
  const check = require('../lib/draft-check'); let seen = '';
  llm.setStream(async ({ messages }) => { seen = messages.map((m) => m.content).join('\n'); return { content: '{"unsupported":[]}', toolCalls: [] }; });
  await check.unsupported(store.createChat(ME), { subject: 'S', body: 'anbei die Bescheinigung als PDF', attachments: [{ driveFileId: 'x', filename: 'Bescheinigung_Beispiel.pdf' }] });
  assert.match(seen, /ATTACHED\n- Bescheinigung_Beispiel\.pdf/);
});

test('layout: a long file name cannot push a card over its border', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/css/zottel.css'), 'utf8');
  assert.match(css, /\.zt-card \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/);
});

test('an attachment on a mail card opens before sending, only for its owner', async () => {
  const { startApp } = require('./helpers'); const asked = [];
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: [] };
    asked.push([email, p.arguments.fileId]);
    return p.arguments.fileId === 'drive-file-pdf' ? { content: [{ type: 'text', text: JSON.stringify({ filename: 'Beispiel.pdf', base64: Buffer.from('%PDF-1').toString('base64') }) }] } : { isError: true, content: [{ type: 'text', text: 'kein PDF' }] };
  });
  const chat = store.createChat(ME);
  const card = store.addCard(chat.id, { tool: 'google_gmail_send', toolCallId: 'x', args: { to: 'a@beispiel.de', subject: 'S', body: 'Hallo', attachments: [{ driveFileId: 'drive-file-pdf', filename: 'a.pdf' }, { driveFileId: 'drive-file-doc', filename: 'b.docx' }, { localPath: '/etc/hostname', filename: 'c' }] } });
  const own = store.addCardFile(card.id, 'neu.txt', 'text/plain', Buffer.from('hallo'));
  const get = async (key, as) => t.call(`/api/cards/${card.id}/attachments/${key}`, { as, redirect: 'manual' });
  const t = await startApp();
  try {
    const pdf = await get('a0', ME);
    assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.match(pdf.headers.get('content-disposition'), /^inline/);
    assert.deepEqual(asked, [[ME, 'drive-file-pdf']]);
    assert.equal((await get('a2', ME)).status, 404, 'a path on the server is never opened');
    assert.match((await get(`f:${own.id}`, ME)).headers.get('content-disposition'), /^attachment/);
    assert.equal((await get('nix', ME)).status, 404);
    assert.equal((await get('a0', 'fremd@beispiel.de')).status, 404);
    assert.equal((await get('a0')).status, 401);
  } finally { await t.close(); }
  assert.deepEqual(await require('../lib/mail-attachment').open(store.cardById(card.id), ME, 'a1'), { url: 'https://drive.google.com/file/d/drive-file-doc/view' });
});

test('regression 18.12.2026: a Drive attachment keeps its name from Drive, not the copy of the model', async () => {
  const me = `${ME}.n`; const chat = store.createChat(me); llm.setStream(async () => ({ content: '{"unsupported":[]}', toolCalls: [] }));
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: [{ name: 'google_gmail_send', inputSchema: {} }] };
    if (p.name !== 'google_drive_get_file_metadata') return { content: [{ type: 'text', text: 'ok' }] };
    const meta = { 'drive-file-pdf': { name: 'Bescheinigung_Beispielstraße 3a.pdf', mimeType: 'application/pdf' }, 'drive-file-doc': { name: 'Brief', mimeType: 'application/vnd.google-apps.document' } }[p.arguments.fileId];
    return meta ? { content: [{ type: 'text', text: JSON.stringify(meta) }] } : { isError: true, content: [{ type: 'text', text: 'nicht gefunden' }] };
  });
  const files = [{ driveFileId: 'drive-file-pdf', filename: 'Bescheinigung_Beispielstrase 3a.pdf' }, { driveFileId: 'drive-file-doc', filename: 'x' }, { driveFileId: 'drive-file-gone', filename: 'bleibt.pdf' }];
  script({ calls: [call('n1', 'use_tool', { name: 'google_gmail_send', arguments: { to: 'a@beispiel.de', subject: 'S', body: 'Hallo, anbei die Bescheinigung.', attachments: files } })] }, { content: 'ok' });
  await agent.sendMessage(chat, me, 'schick die Bescheinigung');
  const [card] = store.cardsOf(chat.id);
  assert.deepEqual(card.args.attachments.map((a) => a.filename), ['Bescheinigung_Beispielstraße 3a.pdf', 'Brief.pdf', 'bleibt.pdf']);
});
