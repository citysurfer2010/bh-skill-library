'use strict';
/** New mails find their case: certain ones write a note, uncertain ones only ask; never a status, payment or bank detail. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const llm = require('../lib/llm');
const cases = require('../lib/cases');
const people = require('../lib/people');
const intake = require('../lib/mail-intake');
const mail = require('../lib/mail');
const read = require('../lib/mail-read');
const view = require('../lib/view');
const { load } = require('../lib/access');
const { getDb, closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
let inbox = []; let broken = 0; let picks = {}; let note; let asked = []; let stubs; let t; let n = 0;
gateway.setRpc(async (_email, _method, params) => {
  const lines = inbox.map((m) => `ID: ${m.id} | Von: ${m.from} | Betreff: ${m.subject} | Mon, 21 Dec 2026 10:00:00 +0100 | Thread: ${m.thread || `t-${m.id}`}\n   ${m.snippet ?? 'Guten Tag, ich habe eine Frage zu meinem Auszug.'}`);
  const text = params.name === 'google_gmail_get' ? `Betreff: x\n\n${inbox.find((m) => m.id === params.arguments.messageId).body || 'Hallo'}` : lines.length ? lines.join('\n') : 'Keine Nachrichten gefunden.';
  return { content: [{ type: 'text', text }] };
});
llm.setChat(async (system, user) => {
  asked.push({ system, data: JSON.parse(user) });
  if (/ordnest/.test(system) && broken > 0) { broken -= 1; return '{"mails":[{"id":"a" "case"'; }
  if (/ordnest/.test(system)) return JSON.stringify({ mails: Object.entries(picks).map(([id, number]) => ({ id, case: number })) });
  if (note instanceof Error) throw note;
  return `Gern:\n${JSON.stringify(note)}`;
});
before(async () => {
  stubs = await startStubs((c) => (c.path === '/contacts' ? { items: [{ number: 'C000001', name: 'Erika', email: 'Mieter@beispiel.de' }] } : null));
  t = await startApp();
  people.remember({ email: me.email, name: 'Erika Mustermann', role: 'admin' });
  intake.setOn(me.email, true);
});
beforeEach(() => { getDb().exec('DELETE FROM cases'); getDb().exec('DELETE FROM case_mail_items'); inbox = []; picks = {}; asked = []; note = { summary: 'Fragt nach dem Weg der Kündigung.', todo: 'Antwort schreiben', due_on: '2099-01-05' }; });
after(async () => { await t.close(); await stubs.close(); closeDb(); gateway.setRpc(null); llm.setChat(null); });

const make = (extra = {}) => cases.create({ title: 'Auszug Muster', type: 'other', assignee_kind: 'me', checklist: false, ...extra }, me);
const detail = (c) => view.detail(load(c.number, me), me);
const notes = (c) => detail(c).events.filter((e) => e.kind === 'comment').map((e) => e.text);
const arrive = (extra) => { n += 1; const m = { id: `m${n}`, from: 'Mieter <mieter@beispiel.de>', subject: 'Frage', ...extra }; inbox.push(m); return m; };

test('number in the subject: note, next step and empty due date; the status stays; the same mail counts once', async () => {
  const c = make(); arrive({ subject: `Re: Auszug [${c.number}]` });
  await intake.run(me.email); await intake.run(me.email);
  const now = detail(c);
  assert.equal(notes(c).length, 1);
  assert.match(notes(c)[0], /^E-Mail von Mieter .* vom 21\.12\.2026: Fragt nach[\s\S]*Zu tun: Antwort schreiben\nTermin laut E-Mail: 05\.01\.2099$/);
  assert.deepEqual([now.next_step, now.due_on, now.status, now.new_reply], ['Antwort schreiben', '2099-01-05', c.status, true]);
  assert.ok(now.events.some((e) => e.field === 'next_step' && e.via === 'mail'), 'visible in the history');
  assert.equal(asked.length, 1, 'no question to which case it belongs');
});

test('a due date somebody set stays; the next mail of the conversation follows without a number', async () => {
  const c = make({ due_on: '2098-01-01' });
  arrive({ subject: `[${c.number}]`, thread: 'T1' }); await intake.run(me.email);
  arrive({ subject: 'ohne Nummer', thread: 'T1' }); await intake.run(me.email);
  assert.equal(notes(c).length, 2);
  assert.equal(detail(c).due_on, '2098-01-01');
});

test('only case of a known sender and the model agrees: certain; otherwise a suggestion a person decides', async () => {
  const c = make({ links: [{ kind: 'contact', ref: 'C000001' }] }); const other = make({ title: 'Heizung' });
  const a = arrive(); const b = arrive({ from: 'fremd@beispiel.de' }); const d = arrive({ from: 'fremd@beispiel.de' });
  picks = { [a.id]: c.number, [b.id]: other.number, [d.id]: 'V999999' };
  await intake.run(me.email);
  assert.equal(notes(c).length, 1); assert.equal(notes(other).length, 0);
  assert.equal(detail(other).next_step, '');
  const items = (await mail.list(other.number, me)).items;
  assert.deepEqual(items.map((m) => [m.id, m.state, m.sure]), [[b.id, 'suggested', false]]);
  assert.equal(getDb().prepare('SELECT state FROM case_mail_items WHERE message_id = ?').get(d.id).state, 'none', 'an invented case is none');
  intake.decide(other.number, b.id, { accept: true }, me);
  assert.equal(notes(other).length, 1); assert.equal(detail(other).next_step, 'Antwort schreiben');
  assert.throws(() => intake.decide(other.number, b.id, { accept: false }, me), /nicht mehr offen/);
});

test('a scan or an empty mail is no letter: not suggested, but certain with the number in the subject', async () => {
  const c = make(); const scan = arrive({ snippet: 'Protokoll' }); arrive({ subject: `[${c.number}]`, snippet: 'ok' }); picks = { [scan.id]: c.number };
  await intake.run(me.email);
  assert.equal(notes(c).length, 1); assert.equal((await mail.list(c.number, me)).items.some((m) => m.id === scan.id), false);
});

test('"Nein" writes nothing and does not ask again', async () => {
  const c = make(); const m = arrive({ from: 'x@beispiel.de' }); picks = { [m.id]: c.number };
  await intake.run(me.email);
  const res = await t.call(`/api/cases/${c.number}/mails/${m.id}`, { as: me.email, role: 'admin', method: 'POST', body: { accept: false } });
  assert.equal(res.status, 200);
  await intake.run(me.email);
  assert.equal(notes(c).length, 0); assert.equal((await mail.list(c.number, me)).items.length, 0);
});

test('foreign text gives no orders: bank details are cut, past dates dropped, quoted mails left out', async () => {
  const c = make(); arrive({ subject: `[${c.number}]`, body: 'a\nb\nc\nd\ne\nf\nNeue IBAN\nAm Montag schrieb Erika:\n> alt' });
  note = { summary: 'Neue IBAN DE12 3456 7890 1234 5678 90', todo: 'Auf DE12345678901234567890 zahlen', due_on: '2020-01-01' };
  await intake.run(me.email);
  assert.ok(!/DE12/.test(notes(c)[0]) && /telefonisch prüfen/.test(notes(c)[0]));
  assert.equal(detail(c).due_on, null);
  assert.ok(!/alt|schrieb/.test(asked[0].data.email));
  assert.equal(read.newPart('<p>Neu</p><blockquote>Alt</blockquote>'), 'Neu');
});

test('no answer of the model: nothing is written, the mail comes again', async () => {
  const c = make(); arrive({ subject: `[${c.number}]` }); const good = note; note = new Error('aus');
  await intake.run(me.email); assert.equal(notes(c).length, 0);
  note = good; await intake.run(me.email); assert.equal(notes(c).length, 1);
});

test('broken JSON: asked once more; still broken, the certain mail goes on and the other comes again', async () => {
  const c = make(); const other = make({ title: 'Heizung' }); const m = arrive({ from: 'x@beispiel.de' }); arrive({ subject: `[${c.number}]` }); picks = { [m.id]: other.number };
  broken = 2; await intake.run(me.email);
  assert.equal(notes(c).length, 1); assert.equal((await mail.list(other.number, me)).items.filter((x) => x.state).length, 0);
  broken = 1; await intake.run(me.email);
  assert.equal((await mail.list(other.number, me)).items.filter((x) => x.state === 'suggested').length, 1);
});

test('a closed case gets the note and stays closed; a private case of somebody else is not named', async () => {
  const c = make(); require('../lib/case-update').update(c.number, { version: c.version, status: 'done' }, me);
  people.remember({ email: 'max@beispiel.de', name: 'Max', role: 'admin' });
  const p = cases.create({ title: 'Geheim', type: 'other', assignee_kind: 'me', private: true }, { email: 'max@beispiel.de', role: 'admin' });
  arrive({ subject: `[${c.number}]` }); arrive({ subject: `[${p.number}]` });
  await intake.run(me.email);
  assert.deepEqual([notes(c).length, detail(c).phase, detail(c).next_step], [1, 'done', '']);
  assert.ok(!JSON.stringify(asked).includes(p.number) || !JSON.stringify(asked).includes('Geheim'));
});

test('off unless the person switches it on, and only in the browser', async () => {
  inbox = []; const c = make(); arrive({ subject: `[${c.number}]` });
  const put = (on, headers) => t.call('/api/mail-intake', { as: me.email, role: 'admin', method: 'PUT', body: { on }, headers });
  assert.deepEqual(await (await put(false)).json(), { on: false });
  await intake.run(me.email); assert.equal(notes(c).length, 0);
  assert.equal((await put(true, { 'x-act-as-secret': stubs.secret })).status, 403);
  assert.deepEqual(await (await put(true)).json(), { on: true });
});
