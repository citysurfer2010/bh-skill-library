'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zottel-'));
const store = require('../lib/store');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');
const events = require('../lib/events');
const { isSafe } = require('../lib/tool-policy');
const { search } = require('../lib/tool-search');
const draft = require('../lib/draft-check');

const ME = 'anna@beispiel.de';
const tool = (name, description = '') => ({ name, description });
const CATALOG = [tool('google_gmail_createDraft', 'Creates an email draft'), tool('google_gmail_attachmentText', 'Reads the text inside attachments'), tool('google_gmail_search', 'Search mails'), tool('google_calendar_listEvents', 'Lists events'), tool('actions_list', 'Determined jobs'), tool('finance_get_housing', 'Rent and housing costs'), tool('netatmo_rooms', 'Temperatures'), tool('webuntis_day', 'Lessons'), tool('bvg_departures', 'Next departures'), tool('finance_search_transactions', 'Search bookings')];
const first = (q) => search(CATALOG, q, 3)[0]?.t.name;
const call = (id, name, args) => ({ id, type: 'function', function: { name: 'use_tool', arguments: JSON.stringify({ name, arguments: args }) } });

test('tools are found with German everyday words', () => {
  for (const [q, name] of [['Anhang lesen', 'google_gmail_attachmentText'], ['Termine heute', 'google_calendar_listEvents'], ['Entwurf schreiben', 'google_gmail_createDraft'], ['Nebenkosten', 'finance_get_housing'], ['Heizung', 'netatmo_rooms'], ['Stundenplan', 'webuntis_day'], ['nächste Bahn', 'bvg_departures'], ['search gmail', 'google_gmail_search']]) assert.equal(first(q), name, q);
  assert.equal(search(CATALOG, 'xyzzy', 3).length, 0);
});

test('policy: storing or handing over files is not just reading', () => {
  assert.equal(isSafe('google_gmail_attachmentText', { messageId: 'x' }), true);
  assert.equal(isSafe('google_gmail_downloadAttachment', { messageId: 'x' }), true);
  for (const k of ['savePath', 'targetDir', 'out_dir', 'localPath']) assert.equal(isSafe('google_gmail_downloadAttachment', { [k]: '/tmp/x' }), false, k);
  assert.equal(isSafe('google_drive_fetch_to_dir', {}), false);
  assert.equal(isSafe('nas_list', { path: '/a' }), true);
});

test('draft check keeps only quotes that really stand in the draft', () => {
  assert.deepEqual(draft.parse('{"unsupported":["überweise ich den Betrag direkt","frei erfunden"]}', 'Dann überweise ich den Betrag direkt.'), ['überweise ich den Betrag direkt']);
  assert.deepEqual(draft.parse('kein JSON', 'x'), []);
  assert.equal(draft.isMail('google_gmail_send', { body: 'kurz' }), false);
  assert.equal(draft.isMail('google_calendar_create', { body: 'x'.repeat(50) }), false);
});

function setup(answers, check) {
  const sent = [];
  gateway.setRpc(async (e, method, params) => { if (method === 'tools/list') return { tools: [] }; sent.push(params); return { content: [{ type: 'text', text: 'ok' }] }; });
  llm.setStream(async ({ model, onText }) => {
    if (model === 'tier:fast') return { content: check(), toolCalls: [] };
    const r = answers.shift() || { content: 'Fertig' }; if (r.content) onText?.(r.content);
    return { content: r.content || '', toolCalls: r.calls || [] };
  });
  return sent;
}
const MAIL = { to: 'a@b.de', subject: 'Frage', body: 'Guten Tag, ich zahle morgen alles. Viele Grüße' };
const found = () => '{"unsupported":["ich zahle morgen alles"]}';

test('an invented promise is sent back once, then shown with a hint', async () => {
  const chat = store.createChat(ME);
  const sent = setup([{ calls: [call('1', 'google_gmail_send', MAIL)] }, { calls: [call('2', 'google_gmail_send', MAIL)] }], found);
  await agent.sendMessage(chat, ME, 'Frag nach der Rechnung');
  const cards = store.cardsOf(chat.id);
  assert.equal(cards.length, 1); assert.equal(sent.length, 0);
  assert.match(cards[0].hint, /ich zahle morgen alles/);
});

test('a trusted mail tool still shows a card when something is not backed', async () => {
  const me = 'trust@beispiel.de'; store.trust(me, 'google_gmail_send');
  const chat = store.createChat(me);
  const sent = setup([{ calls: [call('1', 'google_gmail_send', MAIL)] }, { calls: [call('2', 'google_gmail_send', MAIL)] }], found);
  await agent.sendMessage(chat, me, 'Frag nach'); assert.equal(sent.length, 0); assert.equal(store.pendingCount(chat.id), 1);
});

test('a broken check does not block the card', async () => {
  const chat = store.createChat(ME);
  setup([{ calls: [call('1', 'google_gmail_send', MAIL)] }], () => { throw new Error('weg'); });
  await agent.sendMessage(chat, ME, 'Schreib'); const [card] = store.cardsOf(chat.id);
  assert.equal(card.status, 'pending'); assert.equal(card.hint, null);
});

test('stopping keeps the text that was already readable and does not wait for a slow lookup', async () => {
  const chat = store.createChat(ME);
  llm.setStream(({ signal, onText }) => new Promise((_, no) => { onText('Halber Satz'); signal.addEventListener('abort', () => no(new Error('abort'))); }));
  let run = agent.sendMessage(chat, ME, 'Los'); await new Promise((r) => setTimeout(r, 20));
  assert.equal(events.snapshot(chat.id).text, 'Halber Satz');
  agent.stop(chat.id); await run;
  assert.deepEqual(store.visibleMessages(chat.id).slice(-2).map((m) => m.content.slice(0, 9)), ['Halber Sa', 'Angehalte']);
  assert.equal(events.snapshot(chat.id), null);
  const slow = store.createChat(ME); let release;
  setup([{ calls: [call('1', 'nas_search', {})] }], found);
  gateway.setRpc(async (e, m) => (m === 'tools/list' ? { tools: [] } : new Promise((r) => { release = r; })));
  run = agent.sendMessage(slow, ME, 'Such'); await new Promise((r) => setTimeout(r, 30)); agent.stop(slow.id); await run;
  assert.match(store.visibleMessages(slow.id).at(-1).content, /^Angehalten/); release({ content: [] });
  assert.equal(store.activeMessages(slow.id).filter((m) => m.role === 'tool').length, 1);
});
