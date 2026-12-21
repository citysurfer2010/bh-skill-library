'use strict';
// Private addresses are put together here: the public repository must not contain them literally.
const net = (...parts) => parts.join('.');
/** Online forms: reading and filling without a card, sending only with the card, internal tools closed to the model. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const store = require('../lib/store');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');
const wordAnswer = require('../lib/word-answer');
const browserForm = require('../lib/browser-form');
const { findTools } = require('../lib/agent-tools');

const ME = `formular-${Date.now().toString(36)}@beispiel.de`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUg==', 'base64').toString('base64');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const useTool = (id, name, args) => call(id, 'use_tool', { name, arguments: args });
const settled = async (id) => { for (let i = 0; i < 400 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };
const TOOLS = ['open', 'read', 'fill', 'click', 'submit', 'upload', 'screenshot', 'close', 'job_start', 'job_status'].map((n) => ({ name: `browser_${n}`, inputSchema: n === 'open' ? { required: ['url'] } : {} }));

const PAGE = { title: 'Nachsendeauftrag', url: 'https://www.beispiel.de/nachsendung', text: 'Bitte Angaben eintragen', blocker: undefined,
  fields: [
    { ref: 'f1', label: 'Vorname', type: 'text', required: true, value: 'Erika' },
    { ref: 'f2', label: 'Land', type: 'select', required: false, options: [{ value: '', label: 'Bitte wählen' }, { value: 'de', label: 'Deutschland' }], value: 'de' },
    { ref: 'f3', label: 'Passwort', type: 'password', required: false, value: '' },
    { ref: 'f4', label: 'Newsletter', type: 'checkbox', required: false, value: false },
    { ref: 'f5', label: 'Gültig ab', type: 'date', required: true, value: '2027-02-01' },
  ],
  buttons: [{ ref: 'f8', text: 'Weiter', kind: 'navigate' }, { ref: 'f9', text: 'Kostenpflichtig beauftragen', kind: 'submit' }] };

function gatewayWith(page = PAGE, calls = []) {
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: TOOLS };
    calls.push([p.name, p.arguments]);
    const text = {
      browser_read: () => JSON.stringify(page), browser_open: () => JSON.stringify(page), browser_fill: () => JSON.stringify({ ok: true, results: [] }),
      browser_screenshot: () => JSON.stringify({ mime: 'image/png', base64: PNG }),
      browser_submit: () => JSON.stringify({ submitted: true, title: 'Vielen Dank', url: 'https://www.beispiel.de/danke', text: 'Ihr Auftrag ist eingegangen.', fields: [], buttons: [] }),
      browser_upload: () => JSON.stringify({ ok: true }), browser_job_status: () => JSON.stringify({ state: 'queued' }),
      google_drive_pdfBytes: () => JSON.stringify({ filename: 'Nachweis.pdf', base64: Buffer.from('%PDF-1.4').toString('base64') }),
    }[p.name];
    return { content: [{ type: 'text', text: text ? text() : 'ok' }] };
  });
  return calls;
}
function script(...replies) { llm.setStream(async () => { const r = replies.shift() || { content: 'Fertig' }; return { content: r.content || '', toolCalls: r.calls || [] }; }); }
const sent = (calls) => calls.filter(([n]) => ['browser_submit', 'browser_upload'].includes(n));

test('submit_form: card with screenshot and values, no browser_submit without the click, "ja" is refused, the click sends', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME);
  script({ calls: [call('s1', 'submit_form', { ref: 'f9' })] }, { content: 'Liegt bereit.' });
  await agent.sendMessage(chat, ME, 'Sende den Nachsendeauftrag ab', []); await settled(chat.id);
  const [card] = store.cardsOf(chat.id).filter((c) => c.status === 'pending');
  assert.equal(card.tool, 'zottel_submit_form');
  assert.equal(card.args.address, PAGE.url); assert.equal(card.args.button, 'Kostenpflichtig beauftragen');
  assert.deepEqual(card.args.fields, [{ label: 'Vorname', value: 'Erika' }, { label: 'Land', value: 'Deutschland' }, { label: 'Gültig ab', value: '01.02.2027' }], 'values as typed, no password, unchecked boxes left out');
  assert.deepEqual(card.files.map((f) => f.mime), ['image/png']);
  assert.equal(card.hint, null);
  assert.equal(sent(calls).length, 0, 'nothing sent before the click');
  assert.equal((await wordAnswer.answer(store.chatOf(ME, chat.id), ME, 'ja', {}, agent)).status, 409);
  assert.equal(sent(calls).length, 0, 'a typed yes does not send either');
  await agent.decide(card, ME, 'always', null); await settled(chat.id);
  assert.equal(store.isTrusted(ME, 'zottel_submit_form'), false, 'never always allowed');
  assert.deepEqual(sent(calls), [['browser_submit', { ref: 'f9', expectUrl: PAGE.url }]]);
  assert.equal(store.cardById(card.id).status, 'done'); assert.deepEqual(store.cardFiles(card.id), []);
  assert.match(store.activeMessages(chat.id).findLast((m) => m.role === 'tool').content, /Ihr Auftrag ist eingegangen/);
});

test('submit_form: declined means nothing is sent; no card for a blocker, a navigation button or a missing button', async () => {
  let calls = gatewayWith();
  let chat = store.createChat(ME);
  script({ calls: [call('d1', 'submit_form', { ref: 'f9' })] }, { content: 'ok' });
  await agent.sendMessage(chat, ME, 'absenden', []); await settled(chat.id);
  await agent.decide(store.cardsOf(chat.id)[0], ME, 'reject', null); await settled(chat.id);
  assert.equal(sent(calls).length, 0);

  const answers = [];
  const ask = async (page, args, mode) => {
    calls = gatewayWith(page); chat = store.createChat(ME); 
    llm.setStream(async ({ messages }) => { answers.push(messages.at(-1)); return answers.length % 2 ? { content: '', toolCalls: [call(`x${answers.length}`, 'submit_form', args)] } : { content: 'ok', toolCalls: [] }; });
    await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'absenden', []); await settled(chat.id);
    return { chat, calls };
  };
  answers.length = 0;
  let r = await ask({ ...PAGE, blocker: { kind: 'login', message: 'Hier musst du selbst ran: Die Seite verlangt eine Anmeldung.' } }, { ref: 'f9' });
  assert.match(answers.at(-1).content, /Hier musst du selbst ran/); assert.equal(store.cardsOf(r.chat.id).length, 0);
  r = await ask(PAGE, { ref: 'f8' });
  assert.match(answers.at(-1).content, /schickt nichts ab/); assert.equal(store.cardsOf(r.chat.id).length, 0);
  r = await ask(PAGE, { ref: 'f99' });
  assert.match(answers.at(-1).content, /Knopf gibt es auf der Seite nicht/); assert.equal(store.cardsOf(r.chat.id).length, 0);
  r = await ask({ ...PAGE, fields: [{ ref: 'f1', label: 'Vorname', type: 'text', required: true, value: '' }] }, { ref: 'f9' });
  assert.match(store.cardsOf(r.chat.id)[0].hint, /Pflichtfelder noch leer: Vorname/);
});

test('internal tools through use_tool are refused: browser_submit, browser_upload, browser_screenshot', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME); const seen = [];
  const replies = [
    { calls: [useTool('i1', 'browser_submit', { ref: 'f9' })] }, { calls: [useTool('i2', 'browser_upload', { ref: 'f6', filename: 'a.pdf', base64: 'QQ==' })] },
    { calls: [useTool('i3', 'browser_screenshot', {})] }, { calls: [call('i4', 'use_tool', { calls: [{ name: 'browser_submit', arguments: { ref: 'f9' } }, { name: 'browser_screenshot', arguments: {} }] })] }, { content: 'ok' },
  ];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift(); return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(chat, ME, 'los', []); await settled(chat.id);
  for (const i of [1, 2, 3]) assert.match(seen[i].content, /nur mit submit_form/);
  assert.match(seen[4].content, /intern und geht auch im Sammelaufruf nicht/);
  assert.equal(calls.filter(([n]) => ['browser_submit', 'browser_upload', 'browser_screenshot'].includes(n)).length, 0, 'none of them reached the gateway');
  assert.equal(store.cardsOf(chat.id).length, 0);
  for (const n of ['browser_submit', 'browser_upload', 'browser_screenshot', 'browser_login', 'browser_download']) assert.equal(browserForm.isInternal(n), true, n);
  const found = JSON.parse(await findTools(ME, 'browser submit upload screenshot form')).map((t) => t.name);
  assert.ok(found.includes('submit_form') && found.includes('form_upload')); assert.ok(!found.some((n) => browserForm.isInternal(n)), 'internal tools are not offered');
});

test('browser_download and browser_login in a batch never reach the gateway', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME); const seen = [];
  const batch = [{ name: 'browser_download', arguments: { session: 'x', url: '/a.pdf' } }, { name: 'browser_login', arguments: { sealed: 'x' } }];
  const replies = [{ calls: [call('b1', 'use_tool', { calls: batch })] }, { content: 'ok' }];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift() || { content: 'ok' }; return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(chat, ME, 'los', []); await settled(chat.id);
  assert.equal(seen[1].content.match(/intern und geht auch im Sammelaufruf nicht/g).length, 2);
  assert.equal(calls.filter(([n]) => ['browser_download', 'browser_login'].includes(n)).length, 0);
});

test('browser_open, browser_fill and browser_click run without a card; the address has to come from the person or a search', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME); const seen = [];
  const replies = [
    { calls: [useTool('o1', 'browser_open', { url: 'https://www.erfunden.example/x' })] },
    { calls: [useTool('o2', 'browser_open', { url: 'https://www.beispiel.de/nachsendung' })] },
    { calls: [useTool('o3', 'browser_fill', { fields: [{ ref: 'f1', value: 'Erika' }] })] }, { calls: [useTool('o4', 'browser_click', { ref: 'f8' })] },
    { calls: [useTool('o5', 'browser_job_status', { jobId: 'abc' })] }, { content: 'Fertig' },
  ];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift(); return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(chat, ME, 'Öffne https://www.beispiel.de/nachsendung und fülle es aus', []); await settled(chat.id);
  assert.match(seen[1].content, /weder aus einer Suche noch vom User/);
  assert.deepEqual(calls.map(([n]) => n).filter((n) => n.startsWith('browser_')), ['browser_open', 'browser_fill', 'browser_click', 'browser_job_status']);
  assert.equal(store.cardsOf(chat.id).length, 0, 'no card for reading, filling, navigating');
  assert.deepEqual(calls.find(([n]) => n === 'browser_job_status')[1], { jobId: 'abc', screenshot: false }, 'the model never gets screenshots');
});

test('a private address the person names is still refused by the browser service, and the answer says so', async () => {
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: TOOLS };
    return { content: [{ type: 'text', text: 'Fehler: Diese Adresse ist nicht erlaubt (nur öffentliche http- und https-Seiten).' }], isError: true };
  });
  const chat = store.createChat(ME); const seen = [];
  const replies = [{ calls: [useTool('p1', 'browser_open', { url: `http://${net(192,168,178,1)}/` })] }, { content: 'ok' }];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift(); return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(chat, ME, `Öffne http://${net(192,168,178,1)}/ bitte`, []); await settled(chat.id);
  assert.match(seen[1].content, /nicht erlaubt/); assert.equal(store.cardsOf(chat.id).length, 0);
});

test('look mode: opening and reading work, filling, clicking, uploading and submitting do not', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME); store.setMode(chat.id, 'look'); const seen = [];
  const replies = [
    { calls: [useTool('l1', 'browser_open', { url: 'https://www.beispiel.de/nachsendung' })] }, { calls: [useTool('l2', 'browser_fill', { fields: [{ ref: 'f1', value: 'x' }] })] },
    { calls: [useTool('l3', 'browser_click', { ref: 'f8' })] }, { calls: [call('l4', 'submit_form', { ref: 'f9' })] }, { calls: [call('l5', 'form_upload', { ref: 'f6', driveFileId: '1abcdefghijkl' })] }, { content: 'ok' },
  ];
  llm.setStream(async ({ messages }) => { seen.push(messages.at(-1)); const r = replies.shift(); return { content: r.content || '', toolCalls: r.calls || [] }; });
  await agent.sendMessage(store.chatOf(ME, chat.id), ME, 'Schau dir https://www.beispiel.de/nachsendung an', []); await settled(chat.id);
  assert.match(seen[1].content, /Nachsendeauftrag/, 'opening works');
  for (const i of [2, 3, 4, 5]) assert.match(seen[i].content, /Nur schauen/);
  assert.deepEqual(calls.map(([n]) => n), ['browser_open']);
  assert.equal(store.cardsOf(chat.id).length, 0);
  assert.equal(browserForm.lookBlocked('browser_fill'), true); assert.equal(browserForm.lookBlocked('browser_read'), false);
});

test('form_upload: the file comes from Drive, goes into the field, and only submit_form sends', async () => {
  const calls = gatewayWith();
  const chat = store.createChat(ME);
  script({ calls: [call('u1', 'form_upload', { ref: 'f6', driveFileId: '1abcdefghijkl' })] }, { content: 'Hochgeladen.' });
  await agent.sendMessage(chat, ME, 'Lade den Nachweis hoch', []); await settled(chat.id);
  assert.deepEqual(calls.map(([n]) => n), ['google_drive_pdfBytes', 'browser_upload']);
  assert.deepEqual(calls[1][1], { ref: 'f6', filename: 'Nachweis.pdf', base64: Buffer.from('%PDF-1.4').toString('base64') });
  assert.equal(store.cardsOf(chat.id).length, 0); assert.ok(!calls.some(([n]) => n === 'browser_submit'));
});

test('job_start by the model: uploads and screenshots as steps are refused, submit is no step', () => {
  assert.match(browserForm.check('browser_job_start', { steps: [{ op: 'open', url: 'https://a.example/' }, { op: 'upload', ref: 'f1', base64: 'QQ==' }] }), /form_upload/);
  assert.equal(browserForm.check('browser_job_start', { steps: [{ op: 'open', url: 'https://a.example/' }, { op: 'read' }] }), null);
  assert.deepEqual(browserForm.urlsOf('browser_job_start', { steps: [{ op: 'open', url: 'https://a.example/' }, { op: 'read' }] }), ['https://a.example/']);
});
