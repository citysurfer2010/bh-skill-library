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
const { isSafe } = require('../lib/tool-policy');
const events = require('../lib/events');

const ME = 'anna@beispiel.de';
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
function script(...replies) {
  const seen = [];
  llm.setStream(async ({ messages, onText }) => { seen.push(messages); const r = replies.shift() || { content: 'Fertig' }; if (r.content) onText?.(r.content); return { content: r.content || '', toolCalls: r.calls || [] }; });
  return seen;
}
function tools(handler) {
  const calls = [];
  gateway.setRpc(async (email, method, params) => {
    if (method === 'tools/list') return { tools: [{ name: 'google_gmail_send', description: 'send a mail', inputSchema: {} }, { name: 'icloud_events', description: 'list calendar events', inputSchema: {} }, { name: 'beamer_power', description: 'projector', inputSchema: {} }] };
    calls.push([email, params.name, params.arguments]);
    return handler ? handler(params) : { content: [{ type: 'text', text: 'ok' }] };
  });
  return calls;
}
const settled = async (id) => { for (let i = 0; i < 200 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };

test('policy: reading is safe, changes and unknown tools are not', () => {
  for (const n of ['icloud_events', 'google_gmail_search', 'google_gmail_thread', 'github_pr_status', 'nas_list']) assert.equal(isSafe(n), true, n);
  for (const n of ['google_gmail_send', 'google_gmail_thread_delete', 'beamer_power', 'familycal_new_create', 'github_pr_merge', 'something_odd', 'google_drive_copy_file']) assert.equal(isSafe(n), false, n);
});

test('reading tool runs at once on behalf of the user', async () => {
  const chat = store.createChat(ME); const calls = tools();
  script({ calls: [call('1', 'use_tool', { name: 'icloud_events', arguments: { from: '2026-11-10' } })] }, { content: 'Du hast nichts vor.' });
  await agent.sendMessage(chat, ME, 'Was steht an?');
  assert.deepEqual(calls, [[ME, 'icloud_events', { from: '2026-11-10' }]]);
  assert.equal(store.visibleMessages(chat.id).at(-1).content, 'Du hast nichts vor.');
  assert.equal(store.chatOf(ME, chat.id).title, 'Was steht an?');
});

test('a change waits for the card and runs only after approval', async () => {
  const chat = store.createChat(ME); const calls = tools();
  script({ calls: [call('1', 'use_tool', { name: 'google_gmail_send', arguments: { to: 'a@b.de' } })] }, { content: 'Gesendet.' });
  await agent.sendMessage(chat, ME, 'Schick die Mail');
  assert.equal(calls.length, 0);
  const [card] = store.cardsOf(chat.id);
  assert.equal(card.status, 'pending');
  await agent.decide(card, ME, 'once');
  assert.deepEqual(calls, [[ME, 'google_gmail_send', { to: 'a@b.de', body: '', html: true }]]);
  assert.equal(store.cardById(card.id).status, 'done');
  assert.equal(store.visibleMessages(chat.id).at(-1).content, 'Gesendet.');
});

test('a rejected card does not run and tells the model', async () => {
  const chat = store.createChat(ME); const calls = tools();
  const seen = script({ calls: [call('1', 'use_tool', { name: 'google_gmail_send', arguments: {} })] }, { content: 'Ok, nicht gesendet.' });
  await agent.sendMessage(chat, ME, 'Schick');
  await agent.decide(store.cardsOf(chat.id)[0], ME, 'reject');
  assert.equal(calls.length, 0);
  assert.match(seen.at(-1).at(-1).content, /abgelehnt/);
});

test('"always" trusts the tool for this user only', async () => {
  const chat = store.createChat(ME); const calls = tools();
  script({ calls: [call('1', 'use_tool', { name: 'beamer_power', arguments: {} })] }, { content: 'a' }, { calls: [call('2', 'use_tool', { name: 'beamer_power', arguments: {} })] }, { content: 'b' });
  await agent.sendMessage(chat, ME, 'an');
  await agent.decide(store.cardsOf(chat.id)[0], ME, 'always');
  await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'nochmal');
  assert.equal(calls.length, 2); assert.equal(store.cardsOf(chat.id).length, 1);
  assert.equal(store.isTrusted('ben@beispiel.de', 'beamer_power'), false);
});

test('look mode never changes anything, not even trusted tools', async () => {
  store.trust(ME, 'beamer_power');
  const chat = store.createChat(ME); store.setMode(chat.id, 'look'); const calls = tools();
  const seen = script({ calls: [call('1', 'use_tool', { name: 'beamer_power', arguments: {} }), call('2', 'use_tool', { name: 'google_gmail_send', arguments: {} })] }, { content: 'Geht nicht.' });
  await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'an');
  assert.equal(calls.length, 0); assert.equal(store.cardsOf(chat.id).length, 0);
  assert.match(seen.at(-1).at(-1).content, /Nur schauen/);
});

test('find_tools returns matches, a failing tool is reported, memory and steps work', async () => {
  const chat = store.createChat(ME);
  tools(() => ({ content: [{ type: 'text', text: 'kaputt' }], isError: true }));
  const seen = script(
    { calls: [call('1', 'find_tools', { query: 'calendar' }), call('2', 'use_tool', { name: 'icloud_events', arguments: {} }), call('3', 'remember', { text: 'Mag Tee' }), call('4', 'show_steps', { steps: [{ text: 'A', done: true }] })] },
    { content: 'x' });
  await agent.sendMessage(chat, ME, 'los');
  const results = seen.at(-1).filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(results[0], /icloud_events/); assert.match(results[1], /kaputt/);
  assert.ok(store.memoriesOf(ME).some((m) => m.text === 'Mag Tee'));
  assert.deepEqual(store.stepsOf(chat.id), [{ text: 'A', done: true }]);
});

test('long chats are summarised at a user message and keep working', async () => {
  const chat = store.createChat(ME); tools();
  for (let i = 0; i < 30; i++) { store.addMessage(chat.id, { role: 'user', content: `Frage ${i}` }); store.addMessage(chat.id, { role: 'assistant', content: `Antwort ${i}` }); }
  const seen = script({ content: 'Zusammenfassung' }, { content: 'Weiter' });
  await agent.sendMessage(chat, ME, 'Und jetzt?');
  assert.equal(store.chatOf(ME, chat.id).summary, 'Zusammenfassung');
  const sent = seen.at(-1);
  assert.equal(sent[1].role, 'user'); assert.ok(sent.length < 25); assert.match(sent[0].content, /Zusammenfassung/);
});

test('live events reach subscribers, a model failure gives a plain message', async () => {
  const chat = store.createChat(ME); const got = []; const off = events.subscribe(chat.id, (e) => got.push(e));
  llm.setStream(async () => { throw new Error('intern geheim'); });
  await agent.sendMessage(chat, ME, 'x'); off();
  const last = store.visibleMessages(chat.id).at(-1);
  assert.equal(last.role, 'assistant'); assert.match(last.content, /nicht fertig/); assert.doesNotMatch(last.content, /geheim/);
  assert.equal(got.at(-1).state, 'done'); assert.equal(agent.isRunning(chat.id), false);
});

test('first start: setup chat introduces Zottel, hides the trigger and knows the unlocked areas', async () => {
  const email = 'kind@beispiel.de'; tools();
  const seen = script({ content: 'Hallo, ich bin Zottel!' });
  const chat = agent.startSetup(email);
  await settled(chat.id); await new Promise((r) => setTimeout(r, 20)); await settled(chat.id);
  const system = seen[0][0].content;
  assert.match(system, /very first conversation/); assert.match(system, /iCloud \(Kalender/); assert.match(system, /never hand over finished solutions/);
  assert.deepEqual(store.visibleMessages(chat.id).map((m) => m.content), ['Hallo, ich bin Zottel!']);
  assert.equal(store.profileOf(email).setup_chat_id, chat.id);
  assert.equal(store.chatOf(email, chat.id).kind, 'setup');
});

test('normal chats carry the coach mission but not the setup steps', async () => {
  const chat = store.createChat(ME); tools();
  const seen = script({ content: 'ok' });
  await agent.sendMessage(chat, ME, 'Hilf mir bei Mathe');
  assert.match(seen[0][0].content, /make your person better/); assert.match(seen[0][0].content, /As soon as both are known, write it/); assert.doesNotMatch(seen[0][0].content, /very first conversation/);
});

const endless = (last, rescued) => {
  const requests = [];
  llm.setStream(async ({ messages, tools: offered, toolChoice, onText }) => {
    requests.push({ messages, offered, toolChoice });
    const r = !offered ? rescued : toolChoice === 'none' ? last : { calls: [call(`e${requests.length}`, 'use_tool', { name: 'icloud_events', arguments: {} })] };
    if (r.content) onText?.(r.content);
    return { content: r.content || '', toolCalls: r.calls || [] };
  });
  return requests;
};

test('regression 03.12.2026: at the round limit Zottel answers instead of ending silently', async () => {
  const chat = store.createChat(ME); const calls = tools(); const got = []; const off = events.subscribe(chat.id, (e) => got.push(e));
  const requests = endless({ content: 'Das habe ich gefunden.' });
  await agent.sendMessage(chat, ME, 'Was soll ich antworten?'); off();
  assert.equal(store.visibleMessages(chat.id).at(-1).content, 'Das habe ich gefunden.');
  assert.equal(requests.length, agent.MAX_ROUNDS); assert.equal(calls.length, agent.MAX_ROUNDS - 1);
  assert.match(requests.at(-1).messages[0].content, /last step/); assert.doesNotMatch(requests[0].messages[0].content, /last step/);
  assert.equal(got.at(-1).state, 'done');
});

test('tools demanded in the last round never run, a call without tools brings the answer', async () => {
  const chat = store.createChat(ME); const calls = tools(() => ({ content: [{ type: 'text', text: 'Zahnarzt um 9' }] }));
  const requests = endless({ calls: [call('z', 'use_tool', { name: 'google_gmail_send', arguments: {} })] }, { content: 'Gefunden: Zahnarzt.' });
  await agent.sendMessage(chat, ME, 'Was steht an?');
  const last = store.visibleMessages(chat.id).at(-1);
  assert.match(last.content, /^Gefunden: Zahnarzt\.\n\nSchreib „weiter“/); assert.equal(last.tool_calls, null);
  assert.equal(calls.length, agent.MAX_ROUNDS - 1); assert.equal(store.cardsOf(chat.id).length, 0);
  assert.match(requests.at(-1).messages[1].content, /Was steht an\?[\s\S]*Zahnarzt um 9/); assert.equal(requests.at(-1).messages.length, 2);
});

test('no model answer at all: fixed summary instead of silence', async () => {
  const chat = store.createChat(ME); tools(() => ({ content: [{ type: 'text', text: 'kaputt' }], isError: true }));
  endless({}, {});
  await agent.sendMessage(chat, ME, 'Los');
  assert.match(store.visibleMessages(chat.id).at(-1).content, /nicht fertig[\s\S]*15 Abfragen gemacht, davon 15 ohne Erfolg[\s\S]*„weiter“/);
});

test('stopping leaves a message too', async () => {
  const chat = store.createChat(ME); tools();
  llm.setStream(({ signal }) => new Promise((_, no) => { signal.addEventListener('abort', () => no(new Error('abort'))); }));
  const run = agent.sendMessage(chat, ME, 'Los'); await new Promise((r) => setTimeout(r, 20)); agent.stop(chat.id); await run;
  assert.match(store.visibleMessages(chat.id).at(-1).content, /^Angehalten/);
});

test('batch: reads run at the same time, changes are refused, one failure does not stop the others', async () => {
  const chat = store.createChat(ME); let open = 0; let peak = 0;
  const calls = tools(async (p) => { peak = Math.max(peak, ++open); await new Promise((r) => setTimeout(r, 15)); open--; return p.arguments.n === 2 ? { content: [{ type: 'text', text: 'kaputt' }], isError: true } : { content: [{ type: 'text', text: `ok${p.arguments.n}` }] }; });
  const seen = script({ calls: [call('1', 'use_tool', { calls: [{ name: 'icloud_events', arguments: { n: 1 } }, { name: 'icloud_events', arguments: { n: 2 } }, { name: 'google_gmail_send', arguments: {} }] }), call('2', 'use_tool', { name: 'icloud_events', arguments: { n: 3 } })] }, { content: 'x' });
  await agent.sendMessage(chat, ME, 'los');
  const results = seen.at(-1).filter((m) => m.role === 'tool').map((m) => m.content);
  assert.equal(peak, 3); assert.deepEqual(calls.map((c) => c[1]), Array(3).fill('icloud_events')); assert.equal(store.cardsOf(chat.id).length, 0);
  assert.match(results[0], /ok1[\s\S]*Fehler: kaputt[\s\S]*nur Lesen/); assert.equal(results[1], 'ok3');
});

test('batch never runs trusted changes and is limited', async () => {
  store.trust(ME, 'google_gmail_send');
  const chat = store.createChat(ME); const calls = tools();
  const seen = script({ calls: [call('1', 'use_tool', { calls: [{ name: 'google_gmail_send' }, ...Array(7).fill({ name: 'icloud_events' })] })] }, { content: 'x' });
  await agent.sendMessage(chat, ME, 'los');
  assert.deepEqual(calls.map((c) => c[1]), Array(5).fill('icloud_events')); assert.match(seen.at(-1).at(-1).content, /2 weitere Aufrufe/);
});

test('frequent reading tools are named in the prompt, only if unlocked; find_tools takes several searches', async () => {
  const chat = store.createChat(ME); tools();
  const seen = script({ calls: [call('1', 'find_tools', { query: 'calendar', also: ['mail'] })] }, { content: 'ok' });
  await agent.sendMessage(chat, ME, 'hi');
  assert.match(seen[0][0].content, /- icloud_events\(/); assert.doesNotMatch(seen[0][0].content, /google_gmail_search\(/);
  assert.match(seen.at(-1).at(-1).content, /icloud_events[\s\S]*google_gmail_send/);
});

test('after a restart cut-off conversations get a message and stay usable, finished and waiting ones are untouched', async () => {
  const { recoverInterrupted } = require('../lib/recover');
  const cut = store.createChat(ME); store.addMessage(cut.id, { role: 'user', content: 'x' });
  store.addMessage(cut.id, { role: 'assistant', content: '', toolCalls: [call('t1', 'use_tool', {})] });
  const done = store.createChat(ME); store.addMessage(done.id, { role: 'assistant', content: 'fertig' });
  const wait = store.createChat(ME); store.addMessage(wait.id, { role: 'assistant', content: '', toolCalls: [call('t2', 'use_tool', {})] }); store.addCard(wait.id, { tool: 'google_gmail_send', args: {}, toolCallId: 't2' });
  assert.ok(recoverInterrupted() >= 1);
  const m = store.activeMessages(cut.id);
  assert.equal(m.at(-2).tool_call_id, 't1'); assert.match(m.at(-1).content, /unterbrochen/);
  assert.equal(store.activeMessages(done.id).length, 1); assert.equal(store.activeMessages(wait.id).length, 1);
  const n = m.length; recoverInterrupted(); assert.equal(store.activeMessages(cut.id).length, n);
});

test('own Drive work runs without a card, deleting, sharing and mail keep it (20.12.2026)', () => {
  const { isOwnWork } = require('../lib/tool-policy');
  for (const n of ['google_docs_createLetter', 'google_docs_replaceText', 'google_docs_appendText', 'google_drive_upload_file', 'google_drive_rename_file', 'google_drive_update_file_content', 'google_drive_create_folder', 'google_drive_move_file', 'google_sheets_updateRange', 'google_sheets_createTable']) assert.equal(isOwnWork(n, {}), true, n);
  for (const n of ['google_drive_delete_file', 'google_drive_trash_file', 'google_drive_share', 'google_gmail_send', 'google_calendar_createEvent', 'familycal_create', 'letterxpress_send_letter', 'google_drive_remove_permission']) assert.equal(isOwnWork(n, {}), false, n);
  assert.equal(isOwnWork('google_drive_copy', { fileId: 'x', emailAddress: 'a@beispiel.de' }), false);
  // BH Vorgänge: reading runs, adding to the board runs without a card, changing and removing keep the card
  const { isSafe } = require('../lib/tool-policy');
  for (const n of ['cases_list', 'cases_get', 'cases_types', 'cases_search_targets', 'cases_actions', 'cases_proposals']) assert.equal(isSafe(n, {}), true, n);
  for (const n of ['schema', 'overview', 'portfolio', 'unit', 'place', 'related', 'suggestions', 'list', 'get', 'preview', 'search_targets', 'list_view', 'get_dossier']) assert.equal(isSafe(`properties_${n}`, {}), true, n);
  for (const n of ['create', 'update', 'archive', 'restore', 'statement_save', 'statement_release', 'take_over', 'deposit_reverse', 'deposit_settlement_reverse']) assert.equal(isSafe(`properties_${n}`, {}) || isOwnWork(`properties_${n}`, {}), false, n);
  for (const n of ['statement_cancel', 'deposit_reverse', 'deposit_settlement_reverse']) assert.equal(require('../lib/tool-policy').ALWAYS_CARD.has(`properties_${n}`), true, n);
  for (const n of ['cases_create', 'cases_createSub', 'cases_comment']) { assert.equal(isSafe(n, {}), false, n); assert.equal(isOwnWork(n, { assignee_kind: 'me' }), true, n); }
  assert.equal(isOwnWork('cases_create', { assignee_kind: 'agent' }), false);
  for (const n of ['cases_decideProposal', 'cases_update', 'cases_document', 'cases_link', 'cases_unlink', 'cases_delete']) { assert.equal(isSafe(n, {}), false, n); assert.equal(isOwnWork(n, {}), false, n); }
  // BH Versand: reading runs, creating, changing and discarding a shipment show a card; there is no tool that sends
  for (const n of ['dispatch_list', 'dispatch_get', 'dispatch_balance']) assert.equal(isSafe(n, {}), true, n);
  for (const n of ['dispatch_create', 'dispatch_update', 'dispatch_discard']) { assert.equal(isSafe(n, {}), false, n); assert.equal(isOwnWork(n, {}), false, n); }
});

test('DocHub: list and status run, what reaches other people always shows a card', () => {
  const { ALWAYS_CARD, isSafe, isOwnWork } = require('../lib/tool-policy');
  for (const n of ['dochub_list', 'dochub_status']) assert.equal(isSafe(n, {}), true, n);
  for (const n of ['dochub_prepare', 'dochub_collect']) { assert.equal(isSafe(n, {}), false, n); assert.equal(isOwnWork(n, {}), false, n); }
  // without confirm only a preview comes back, with confirm it is a card
  for (const n of ['dochub_send', 'dochub_remind', 'dochub_void']) {
    assert.equal(isSafe(n, { document: 'd1' }), true, n);
    assert.equal(isSafe(n, { document: 'd1', confirm: true }), false, n);
    assert.equal(isSafe(n, '{"confirm":true}'), false, n);
    assert.equal(isOwnWork(n, { confirm: true }), false, n);
    assert.equal(ALWAYS_CARD.has(n, {}), true, n);
  }
});

test('BH Immobilien: money, accounts and what leaves the house always show a card (22.12.2026)', () => {
  const { ALWAYS_CARD, isSafe } = require('../lib/tool-policy');
  for (const n of ['repair_decide', 'weg_change', 'statement_release', 'statement_dispatch']) assert.equal(ALWAYS_CARD.has(`properties_${n}`, {}), true, n);
  for (const object of ['bank_account', 'account_assignment', 'charge', 'tax_notice', 'contract', 'standing_order', 'standing_order_item', 'term', 'deposit', 'deposit_movement', 'deposit_claim', 'deposit_settlement']) {
    for (const n of ['properties_create', 'properties_update']) assert.equal(ALWAYS_CARD.has(n, { object }), true, `${n} ${object}`);
  }
  assert.equal(ALWAYS_CARD.has('properties_create', { object: 'agreement', children: { term: [] } }), true, 'money in the parts counts too');
  assert.equal(ALWAYS_CARD.has('properties_create', { object: 'building' }), false);
  assert.equal(isSafe('properties_weg_account', { suggest: true }), true);
});

test('BH Vorgänge: which calls need a card, by what was read before (22.12.2026)', async () => {
  const names = ['cases_types', 'cases_list', 'cases_get', 'cases_create', 'cases_createSub', 'cases_comment', 'cases_update', 'google_gmail_search', 'google_drive_rename_file'];
  const cardsAfter = async (...steps) => {
    const chat = store.createChat(ME);
    gateway.setRpc(async (email, method, params) => {
      if (method === 'tools/list') return { tools: names.map((name) => ({ name, description: name, inputSchema: {} })) };
      // V000002 is work of the development agent
      return { content: [{ type: 'text', text: JSON.stringify({ assignee_kind: params.arguments.number === 'V000002' ? 'agent' : 'me' }) }] };
    });
    script(...steps.map(([name, args], i) => ({ calls: [call(String(i), 'use_tool', Array.isArray(name) ? { calls: name.map((n) => ({ name: n })) } : { name, arguments: args || {} })] })), { content: 'ok' });
    await agent.sendMessage(chat, ME, 'los');
    return store.cardsOf(chat.id).map((c) => c.tool);
  };
  const create = ['cases_create', { title: 'x', type: 'other', assignee_kind: 'me' }];
  const sub = ['cases_createSub', { number: 'V000001', title: 'x' }];
  const comment = ['cases_comment', { number: 'V000001', text: 'x' }];
  const list = ['cases_list']; const get = ['cases_get', { number: 'V000001' }]; const mail = ['google_gmail_search', { query: 'x' }];
  const rename = ['google_drive_rename_file', { fileId: 'x', name: 'y' }];
  assert.deepEqual(await cardsAfter(['cases_types'], create), []);
  assert.deepEqual(await cardsAfter(list, create), []);
  assert.deepEqual(await cardsAfter([['cases_types', 'cases_list']], create), []);
  assert.deepEqual(await cardsAfter(create, sub, comment), []);
  assert.deepEqual(await cardsAfter(get, create), []);
  assert.deepEqual(await cardsAfter(list, rename), ['google_drive_rename_file']);
  assert.deepEqual(await cardsAfter(create, rename), []);
  assert.deepEqual(await cardsAfter(mail, create), ['cases_create']);
  assert.deepEqual(await cardsAfter(mail, comment), ['cases_comment']);
  assert.deepEqual(await cardsAfter(['cases_create', { title: 'x', type: 'tech', assignee_kind: 'agent' }]), ['cases_create']);
  assert.deepEqual(await cardsAfter(['cases_createSub', { number: 'V000002', title: 'x' }]), ['cases_createSub']);
  assert.deepEqual(await cardsAfter(['cases_comment', { number: 'V000002', text: 'x' }]), ['cases_comment']);
  for (const n of ['cases_create', 'cases_createSub', 'cases_update']) store.trust(ME, n);
  assert.deepEqual(await cardsAfter(['cases_create', { title: 'x', type: 'tech', assignee_kind: 'agent' }]), ['cases_create']);
  assert.deepEqual(await cardsAfter(['cases_update', { number: 'V000002', version: 1, next_step: 'x' }]), ['cases_update']);
  assert.deepEqual(await cardsAfter(['cases_update', { number: 'V000001', version: 1, next_step: 'x' }]), []);
  assert.deepEqual(await cardsAfter(list, ['cases_update', { number: 'V000001', version: 1, next_step: 'x' }]), ['cases_update']);
  assert.deepEqual(await cardsAfter(list, create), []);
});

test('system prompt: the properties line appears exactly once and the prompt stays small', () => {
  const { systemPrompt } = require('../lib/prompt');
  const text = systemPrompt('anna@beispiel.de', { kind: 'chat', mode: 'act' });
  assert.equal(text.split('BH Immobilien holds the rented flats').length - 1, 1);
  const lines = text.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(new Set(lines).size, lines.length, 'no rule twice');
  assert.ok(text.length < 25_000, `prompt has ${text.length} characters`);
});

test('case titles read through BH Immobilien count as case text', () => {
  const { CASE_TEXT } = require('../lib/card-rules');
  assert.equal(CASE_TEXT.test('properties_related'), true);
  assert.equal(CASE_TEXT.test('properties_overview'), false);
});

test('cancelling a settlement is always a card, also after "immer erlauben"', async () => {
  const chat = store.createChat(ME);
  gateway.setRpc(async (email, method) => (method === 'tools/list' ? { tools: [{ name: 'properties_statement_cancel', description: 'x', inputSchema: {} }] } : { content: [{ type: 'text', text: 'ok' }] }));
  const ask = () => script({ calls: [call('1', 'use_tool', { name: 'properties_statement_cancel', arguments: { number: 'NK-0001', version: 2, reason: 'x' } })] }, { content: 'ok' });
  ask();
  await agent.sendMessage(chat, ME, 'storniere');
  await agent.decide(store.cardsOf(chat.id)[0], ME, 'always');
  assert.equal(store.isTrusted(ME, 'properties_statement_cancel'), false);
  store.trust(ME, 'properties_statement_cancel');
  ask();
  await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'nochmal');
  assert.equal(store.cardsOf(chat.id).length, 2);
});
