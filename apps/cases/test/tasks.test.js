'use strict';
/** Actions: what is to be done, over all cases; a mail goes out only by the click of its owner, once, and as it was seen. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const cases = require('../lib/cases');
const update = require('../lib/case-update');
const people = require('../lib/people');
const mailText = require('../lib/mail-text');
const { getDb, closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
const BELOW = '<br><br><span class="gmail_signature_prefix">-- </span><br><div class="gmail_signature"><b>Erika</b></div>';
let t; let stubs; let drafts; let calls; let broken = '';
gateway.setRpc(async (_email, _m, { name, arguments: a }) => {
  calls.push([name, a]); const d = drafts[a.draftId]; const out = (text, isError) => ({ content: [{ type: 'text', text }], isError });
  if (broken === name) throw new Error('timeout');
  if (!d) return out('gmail.getDraft Fehler 404: Not Found', true);
  if (name === 'google_gmail_getDraft') return out(JSON.stringify(d));
  if (name === 'google_gmail_updateDraft') Object.assign(d, { to: a.to, cc: a.cc || '', subject: a.subject, body: a.body });
  if (name === 'google_gmail_sendDraft') delete drafts[a.draftId];
  return out('ok');
});
before(async () => { stubs = await startStubs(() => null); t = await startApp(); for (const [email, name] of [[me.email, 'Erika'], ['max@beispiel.de', 'Max']]) people.remember({ email, name, role: 'admin' }); });
beforeEach(() => { getDb().exec('DELETE FROM cases'); calls = []; broken = ''; drafts = { r1: { to: 'v@beispiel.de', cc: '', bcc: '', subject: 'Stellplatz [V]', html: true, body: `<p>Guten Tag,</p><ul><li>Punkt <strong>eins</strong></li></ul>${BELOW}`, attachments: [] } }; });
after(async () => { await t.close(); await stubs.close(); closeDb(); gateway.setRpc(null); });

const make = (extra = {}) => cases.create({ title: 'Stellplatz', type: 'other', assignee_kind: 'me', checklist: false, ...extra }, me);
const api = async (method, url, body, as = me.email, headers) => { const r = await t.call(`/api${url}`, { as, role: 'admin', method, body, headers }); return { status: r.status, data: await r.json() }; };
const mailTask = async (c) => { const r = await api('POST', `/cases/${c.number}/tasks`, { kind: 'mail', title: 'E-Mail senden', draft_id: 'r1' }); return r.data.tasks.open[0]; };
const sent = () => calls.filter(([n]) => n === 'google_gmail_sendDraft').length;

test('a mail action: read, send unchanged, done and in the history; the number goes into the subject', async () => {
  const c = make(); drafts.r1.subject = `Stellplatz [${c.number}]`; const task = await mailTask(c); const url = `/cases/${c.number}/tasks/${task.id}`;
  const { data: seen } = await api('GET', `${url}/mail`);
  assert.deepEqual([seen.html, seen.below], ['<p>Guten Tag,</p><ul><li>Punkt <strong>eins</strong></li></ul>', '<br><br>-- <br><div><b>Erika</b></div>']);
  const out = await api('POST', `${url}/send`, { rev: seen.rev });
  assert.equal(out.status, 200); assert.equal(sent(), 1); assert.ok(!calls.some(([n]) => n.includes('update')));
  assert.deepEqual([out.data.tasks.done[0].id, out.data.tasks.done[0].sent], [task.id, true]); assert.equal((await api('PATCH', url, { done: false })).status, 409, 'what was sent stays sent'); assert.ok(!out.data.tasks.open.some((x) => x.kind === 'mail'));
  assert.ok(out.data.events.some((e) => e.text.startsWith('E-Mail gesendet an v@beispiel.de')));
  assert.equal((await api('POST', `${url}/send`, { rev: seen.rev })).status, 409); assert.equal(sent(), 1);
});

test('changed text: the signature stays, only harmless HTML goes out, a missing number is added', async () => {
  const c = make(); const task = await mailTask(c); const url = `/cases/${c.number}/tasks/${task.id}`;
  const { data: seen } = await api('GET', `${url}/mail`);
  await api('POST', `${url}/send`, { rev: seen.rev, html: '<p onclick="x()">Neu <script>x</script><b>fett</b></p><ul><li>a <a href="javascript:1">b</a></li></ul><img src=x onerror=1>' });
  const a = calls.find(([n]) => n === 'google_gmail_updateDraft')[1];
  assert.equal(a.body, `<p>Neu <b>fett</b></p><ul><li>a <a>b</a></li></ul>${BELOW}`);
  assert.deepEqual([a.signature, a.subject], [false, `Stellplatz [V] [${c.number}]`]);
});

test('not what was seen, gone, no answer or another person: nothing is marked as sent', async () => {
  const c = make(); const task = await mailTask(c); const url = `/cases/${c.number}/tasks/${task.id}`;
  const { data: seen } = await api('GET', `${url}/mail`);
  drafts.r1.body = '<p>Anders</p>'; assert.equal((await api('POST', `${url}/send`, { rev: seen.rev })).status, 409);
  assert.equal((await api('POST', `${url}/send`, {})).status, 409);
  const again = (await api('GET', `${url}/mail`)).data; assert.equal((await api('POST', `${url}/send`, { rev: again.rev }, 'max@beispiel.de')).status, 403);
  assert.equal((await api('POST', `${url}/send`, { rev: again.rev }, me.email, { 'x-act-as-secret': stubs.secret })).status, 403, 'never a tool');
  assert.equal(sent(), 0);
  broken = 'google_gmail_sendDraft'; const lost = await api('POST', `${url}/send`, { rev: (await api('GET', `${url}/mail`)).data.rev });
  assert.equal(lost.status, 502); assert.match(lost.data.error, /Gesendet/);
  broken = ''; drafts = {}; assert.equal((await api('GET', `${url}/mail`)).status, 410);
  assert.equal((await api('GET', `/cases/${c.number}`)).data.tasks.open[0].kind, 'mail');
});

test('sending failed after a change: the second attempt goes through, once', async () => {
  const c = make(); const task = await mailTask(c); const url = `/cases/${c.number}/tasks/${task.id}`; const { data: seen } = await api('GET', `${url}/mail`);
  const body = { rev: seen.rev, html: '<p>Neu</p>' };
  broken = 'google_gmail_sendDraft'; assert.equal((await api('POST', `${url}/send`, body)).status, 502); broken = '';
  assert.equal((await api('POST', `${url}/send`, body)).status, 200);
  assert.equal(calls.filter(([n]) => n === 'google_gmail_updateDraft').length, 1);
});

test('derived actions: next step, planning, date of receipt; stored ones replace the next step', async () => {
  const a = make({ next_step: 'Anrufen', due_on: '2020-01-01' }); const b = make({ title: 'Ohne Schritt' });
  const n = cases.create({ type: 'utility_statement', title: 'NK', topic: '2025', assignee_kind: 'me' }, me);
  getDb().prepare("UPDATE cases SET status = 'sent', phase = 'waiting', next_step = 'alt' WHERE id = (SELECT id FROM cases WHERE number = ?)").run(n.number);
  const kinds = async () => Object.fromEntries((await api('GET', '/actions')).data.items.map((x) => [x.case.number, x.kind]));
  assert.deepEqual(await kinds(), { [a.number]: 'next', [b.number]: 'plan', [n.number]: 'date' });
  const { data } = await api('GET', '/actions'); assert.deepEqual([data.items[0].case.number, data.items[0].due_class], [a.number, 'overdue'], 'the earliest first');
  assert.equal((await api('GET', '/actions', undefined, 'max@beispiel.de')).data.total, 0, 'only my own');
  const added = await api('POST', `/cases/${a.number}/tasks`, { title: 'Anwalt anrufen', detail: 'Unterlagen mitschicken', due_on: '2099-01-01' });
  assert.deepEqual(added.data.tasks.open.map((x) => x.title), ['Anwalt anrufen']);
  const id = added.data.tasks.open[0].id; const patch = (body) => api('PATCH', `/cases/${a.number}/tasks/${id}`, body);
  assert.equal((await patch({ done: true })).data.tasks.open[0].kind, 'next');
  assert.equal((await patch({ done: false })).data.tasks.open[0].title, 'Anwalt anrufen');
  assert.equal((await patch({ remove: true })).data.tasks.open[0].kind, 'next');
  update.update(b.number, { version: b.version, status: 'done' }, me); assert.ok(!(b.number in await kinds()), 'a closed case asks for nothing');
});

test('"Nicht machen" needs a reason, is in the history and can be taken back, also for derived actions', async () => {
  const c = make({ next_step: 'Anrufen' }); const url = `/cases/${c.number}/tasks`; const skip = (body) => api('POST', `${url}/skip`, body);
  const id = (await api('POST', url, { title: 'Anwalt fragen' })).data.tasks.open[0].id;
  assert.equal((await skip({ action: id, reason: ' ' })).status, 400);
  let { data } = await skip({ action: id, reason: 'Zu teuer' });
  assert.deepEqual([data.tasks.done[0].reason, data.tasks.open[0].kind], ['Zu teuer', 'next']);
  assert.ok(data.events.some((e) => e.new_value === 'Nicht gemacht' && /Grund: Zu teuer/.test(e.text)));
  assert.equal((await skip({ action: id, reason: 'x' })).status, 409);
  data = (await skip({ kind: 'next', reason: 'Hat sich erledigt' })).data; assert.deepEqual([data.next_step, data.tasks.open[0].kind], ['', 'plan']);
  data = (await skip({ kind: 'plan', reason: 'Ruht' })).data; assert.equal(data.tasks.open.length, 0);
  const row = data.tasks.done.find((x) => x.reason === 'Ruht'); data = (await api('PATCH', `${url}/${row.id}`, { done: false })).data;
  assert.equal(data.tasks.open[0].kind, 'plan'); assert.ok(!data.tasks.done.some((x) => x.id === row.id));
  const step = data.tasks.done.find((x) => x.title === 'Anrufen'); data = (await api('PATCH', `${url}/${step.id}`, { done: false })).data;
  assert.deepEqual(data.tasks.open.map((x) => [x.title, x.reason]), [['Anrufen', '']]);
  assert.equal((await skip({ kind: 'payment', reason: 'x' })).status, 404);
});

test('refused: no title, wrong day, script address, mail without draft, action of another case', async () => {
  const c = make(); const other = make(); const add = async (body) => (await api('POST', `/cases/${c.number}/tasks`, body)).status;
  assert.deepEqual([await add({}), await add({ title: 'x', due_on: '2026-02-31' }), await add({ title: 'x', kind: 'link', url: 'javascript:1' }), await add({ title: 'x', kind: 'link', url: '//boese.de' }), await add({ title: 'x', kind: 'mail' })], [400, 400, 400, 400, 400]);
  const task = await mailTask(c); assert.equal((await api('PATCH', `/cases/${other.number}/tasks/${task.id}`, { done: true })).status, 404);
});

test('the draft: own text, signature and quotation; plain drafts and the words for the history', () => {
  const own = mailText.split('<p>A</p><blockquote>„Verzicht“</blockquote><p>B</p><blockquote type="cite">alt</blockquote>');
  assert.equal(own.own, '<p>A</p><blockquote>„Verzicht“</blockquote><p>B</p>', 'a quotation of our own is part of the letter');
  assert.equal(mailText.toText(`${own.own}<ul><li>eins</li><li>zwei &amp; drei</li></ul>`), 'A\n\n„Verzicht“\n\nB\n\n- eins\n- zwei & drei');
  assert.equal(mailText.fromPlain('Hallo <x>\nzwei\n\ndrei'), '<p>Hallo &lt;x&gt;<br>zwei</p><p>drei</p>');
  assert.equal(mailText.sanitize('<p>a<b>b</p><svg onload=1></svg><a href="https://beispiel.de/?a=1&amp;b=2" onclick=1>c</a>'), '<p>a<b>b</b></p><a href="https://beispiel.de/?a=1&amp;b=2">c</a>');
});

test('in a case the earliest action comes first, those without a day last', async () => {
  const c = make(); const post = (title, due_on) => api('POST', `/cases/${c.number}/tasks`, { title, due_on });
  await post('ohne'); await post('spät', '2099-01-01'); await post('früh', '2020-01-01');
  assert.deepEqual((await api('GET', `/cases/${c.number}`)).data.tasks.open.map((t) => t.title), ['früh', 'spät', 'ohne']);
});

test('without a day money comes first and a case without a plan last; a suggested mail is never overdue', async () => {
  const max = { email: 'max@beispiel.de', role: 'admin' }; const put = (title, extra = {}) => cases.create({ title, type: 'other', assignee_kind: 'me', checklist: false, ...extra }, max);
  put('Ohne Plan'); const pay = put('Mit Zahlung'); const late = put('Mit E-Mail', { due_on: '2020-01-01', next_step: 'Antworten' }); const db = getDb();
  const id = (c) => db.prepare('SELECT id FROM cases WHERE number = ?').get(c.number).id;
  db.prepare("INSERT INTO case_links (case_id, kind, ref, created_by) VALUES (?, 'payment', '77', ?)").run(id(pay), max.email);
  db.prepare("INSERT INTO case_mail_items (email, message_id, case_id, state, subject, sender, at, created_at) VALUES (?, 'm1', ?, 'suggested', 'Rückfrage', 'Vera <v@beispiel.de>', '2026-12-01', '2026-12-01')").run(max.email, id(late));
  const { items } = (await api('GET', '/actions', undefined, max.email)).data;
  assert.deepEqual(items.map((x) => [x.kind, x.due_on, x.due_class || '']), [['next', '2020-01-01', 'overdue'], ['payment', null, ''], ['assign', null, ''], ['plan', null, '']]);
});
