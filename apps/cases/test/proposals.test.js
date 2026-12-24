'use strict';
/** A matter without a case: new mails and documents lead to one suggestion; only a person's yes creates or links anything. */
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
const docs = require('../lib/doc-intake');
const rule = require('../lib/case-rule');
const { getDb, closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
const NEW = { decision: 'new', title: 'Verkehrsunfall 12.03.2025 – Kleinwagen', type: 'insurance_claim', description: 'Auffahrunfall, Gegner bestreitet. Konto DE12345678901234567890', next_step: 'Fotos an die Anwältin schicken', due_on: '2099-01-05', reason: 'Schaden mit Schriftwechsel' };
let inbox = []; let papers = []; let verdict; let asked = []; let maybe; let stubs; let t;
gateway.setRpc(async (_e, _m, params) => {
  const text = params.name === 'google_gmail_get' ? `Betreff: x\n\n${inbox.find((m) => m.id === params.arguments.messageId).body || 'Es geht um den Unfall.'}`
    : inbox.map((m) => `ID: ${m.id} | Von: ${m.from || 'Kanzlei <kanzlei@beispiel.de>'} | Betreff: ${m.subject || 'Unfall'} | Mon, 21 Dec 2026 10:00:00 +0100 | Thread: ${m.thread || `t-${m.id}`}\n   Guten Tag, es geht um Ihren Unfall vom März.`).join('\n') || 'Keine Nachrichten gefunden.';
  return { content: [{ type: 'text', text }] };
});
llm.setChat(async (system, user) => {
  const data = JSON.parse(user); asked.push({ system, data });
  if (/ordnest/.test(system)) return JSON.stringify({ mails: data.mails.map((m) => ({ id: m.id, case: null, new: maybe })) });
  if (/Du prüfst/.test(system)) { const v = typeof verdict === 'function' ? verdict(data) : verdict; if (v instanceof Error) throw v; return JSON.stringify(v); }
  return JSON.stringify({ summary: 'Notiz', todo: '', due_on: '' });
});
before(async () => {
  stubs = await startStubs((c) => (c.path === '/documents/recent' ? { items: papers } : c.path === '/contacts' ? { items: [] } : null));
  t = await startApp();
  people.remember({ email: me.email, name: 'Erika Mustermann', role: 'admin' }); people.remember({ email: 'max@beispiel.de', name: 'Max', role: 'admin' });
  intake.setOn(me.email, true);
});
beforeEach(() => { for (const x of ['case_doc_items', 'case_mail_items', 'case_proposals', 'cases']) getDb().exec(`DELETE FROM ${x}`); inbox = []; papers = []; asked = []; maybe = true; verdict = NEW; });
after(async () => { await t.close(); await stubs.close(); closeDb(); gateway.setRpc(null); llm.setChat(null); });

const api = async (method, url, body, as = me.email) => { const r = await t.call(`/api${url}`, { as, role: 'admin', method, body }); return { status: r.status, data: await r.json() }; };
const paper = (number, extra = {}) => ({ number, title: 'Schreiben', sender_name: 'Musterversicherung', summary: '', mail_id: '', text: 'Zum Unfall', ...extra });
const actions = async () => (await api('GET', '/actions')).data.items;
const make = (extra) => cases.create({ title: 'Unfall', type: 'insurance_claim', assignee_kind: 'me', checklist: false, ...extra }, me);
const count = () => getDb().prepare('SELECT count(*) AS n FROM cases').get().n;

test('a mail about a matter without a case: one suggestion, nothing created; its document and the next mail join it', async () => {
  inbox = [{ id: 'm1', thread: 'T1' }]; papers = [paper('D000001', { mail_id: 'm1' })];
  await intake.run(me.email); await docs.run(me.email);
  inbox.push({ id: 'm2', thread: 'T1' }); await intake.run(me.email); await intake.run(me.email);
  const [a, ...more] = await actions();
  assert.deepEqual([more.length, a.kind, a.case, a.title, count()], [0, 'proposal', null, `Vorgang anlegen: ${NEW.title}`, 0]);
  assert.deepEqual(a.suggestion.sources.map((s) => s.ref), ['m1', 'm2', 'D000001']);
  assert.ok(!/DE12/.test(a.suggestion.description), 'no bank details');
  assert.equal(asked.filter((x) => /Du prüfst/.test(x.system)).length, 1, 'read once');
});

test('"Anlegen" creates the complete case with mails and documents, once; the conversation follows it from then on', async () => {
  inbox = [{ id: 'm1', thread: 'T1' }]; papers = [paper('D000001', { mail_id: 'm1' })];
  await intake.run(me.email); await docs.run(me.email);
  const id = (await actions())[0].proposal;
  assert.equal((await api('POST', `/proposals/${id}`, { accept: true }, 'max@beispiel.de')).status, 404, 'only the person it is for');
  assert.equal((await api('POST', `/proposals/${id}`, {})).status, 400);
  const { data } = await api('POST', `/proposals/${id}`, { accept: true });
  const c = (await api('GET', `/cases/${data.number}`)).data;
  assert.deepEqual([c.type, c.title, c.next_step, c.due_on], ['insurance_claim', NEW.title, NEW.next_step, NEW.due_on]);
  assert.deepEqual(c.links.map((l) => l.ref), ['D000001']);
  assert.equal((await api('POST', `/proposals/${id}`, { accept: true })).status, 404);
  inbox.push({ id: 'm2', thread: 'T1' }); await intake.run(me.email);
  assert.equal(getDb().prepare("SELECT count(*) AS n FROM case_mail_items WHERE state = 'linked'").get().n, 2);
  assert.equal(count(), 1);
});

test('"Nein": gone, and neither the conversation nor its document asks again', async () => {
  inbox = [{ id: 'm1', thread: 'T1' }]; await intake.run(me.email);
  await api('POST', `/proposals/${(await actions())[0].proposal}`, { accept: false });
  inbox.push({ id: 'm2', thread: 'T1' }); papers = [paper('D000001', { mail_id: 'm1' })];
  await intake.run(me.email); await docs.run(me.email);
  assert.deepEqual([(await actions()).length, count()], [0, 0]);
  const { id } = getDb().prepare('SELECT id FROM case_proposals').get();
  assert.equal((await api('POST', `/proposals/${id}`, { reopen: true }, 'max@beispiel.de')).status, 404);
  assert.equal((await api('POST', `/proposals/${id}`, { reopen: true })).status, 200); assert.equal((await actions()).length, 1, 'taken back');
  assert.equal((await api('POST', `/proposals/${id}`, { reopen: true })).status, 404);
});

test('to an existing case instead: links and a note there, no second case', async () => {
  const c = make(); papers = [paper('D000002')]; await docs.run(me.email);
  const a = (await actions()).find((x) => x.kind === 'proposal');
  await api('POST', `/proposals/${a.proposal}`, { accept: true, case: c.number });
  const now = (await api('GET', `/cases/${c.number}`)).data;
  assert.deepEqual([now.links.map((l) => l.ref), count()], [['D000002'], 1]);
  assert.ok(now.events.some((e) => e.kind === 'comment' && e.text.includes(NEW.title)));
});

test('a document is certain by its mail, by the number in brackets or by a file number only one case has; without the model', async () => {
  const c = make({ fields: { claim_no: 'AS2026-12345678' } }); make({ title: 'Anderer Schaden', fields: { claim_no: 'K-1' } });
  papers = [paper('D000001', { text: 'Schaden-Nr. AS2026 12345678' }), paper('D000002', { text: `Ihr Zeichen [${c.number}]` })];
  await docs.run(me.email); await docs.run(me.email);
  const now = (await api('GET', `/cases/${c.number}`)).data;
  assert.deepEqual(now.links.map((l) => l.ref), ['D000001', 'D000002']); assert.equal(asked.length, 0);
  assert.ok(now.events.some((e) => e.kind === 'link' && e.via === 'document'));
});

test('a file number two cases share decides nothing; the model only suggests, "Zuordnen" links', async () => {
  const c = make({ fields: { claim_no: 'AS2026-12345678' } }); make({ fields: { claim_no: 'AS2026-12345678' } });
  verdict = { decision: 'case', number: c.number, reason: 'Gleiche Schadennummer' }; papers = [paper('D000001', { text: 'AS2026-12345678' })];
  await docs.run(me.email);
  const a = (await actions()).find((x) => x.kind === 'assign');
  assert.deepEqual([a.case.number, a.title, a.url], [c.number, 'Dokument zuordnen: Schreiben', '/dms/d/D000001']);
  assert.equal((await api('GET', `/cases/${c.number}`)).data.links.length, 0);
  await api('POST', `/proposals/${a.proposal}`, { accept: true });
  assert.deepEqual((await api('GET', `/cases/${c.number}`)).data.links.map((l) => l.ref), ['D000001']);
});

test('two documents of the same matter make one suggestion: the second one sees the first', async () => {
  verdict = (d) => (d.vorschlaege.length ? { decision: 'proposal', proposal: d.vorschlaege[0].id } : NEW);
  papers = [paper('D000001'), paper('D000002')]; await docs.run(me.email);
  assert.deepEqual((await actions()).map((a) => a.suggestion.sources.length), [2]);
});

test('invented numbers, unknown types and doubt lead to nothing wrong; without an answer the document comes again', async () => {
  verdict = { decision: 'case', number: 'V999999' }; papers = [paper('D000001')]; await docs.run(me.email);
  assert.equal((await actions()).length, 0);
  verdict = new Error('aus'); papers = [paper('D000002')]; await docs.run(me.email); assert.equal((await actions()).length, 0);
  verdict = { ...NEW, type: 'erfunden', due_on: '2020-01-01' }; await docs.run(me.email);
  assert.deepEqual((await actions()).map((a) => [a.suggestion.type, a.suggestion.due_on]), [['other', null]]);
});

test('mails: no case needed asks no further; the full text may still find the case, then it is only a suggestion', async () => {
  maybe = false; inbox = [{ id: 'm1' }]; await intake.run(me.email);
  assert.deepEqual([asked.length, (await actions()).length], [1, 0]);
  const c = make(); maybe = true; verdict = { decision: 'case', number: c.number }; inbox = [{ id: 'm2' }]; await intake.run(me.email);
  assert.deepEqual((await actions()).filter((a) => a.kind === 'assign').map((a) => [a.case.number, a.message]), [[c.number, 'm2']]);
});

test('the words of the search find a suggestion, any other filter hides it; switched off nothing is read', async () => {
  papers = [paper('D000001')]; await docs.run(me.email);
  const n = async (q) => (await api('GET', `/actions${q}`)).data.items.length;
  assert.deepEqual([await n('?q=kleinwagen'), await n('?q=heizung'), await n('?type=other')], [1, 0, 0]);
  intake.setOn(me.email, false); papers = [paper('D000009')]; await docs.run(me.email); intake.setOn(me.email, true);
  assert.equal(getDb().prepare('SELECT count(*) AS n FROM case_doc_items').get().n, 1);
});

test('one rule for all: the check asks with it and tools read it in cases_types', async () => {
  papers = [paper('D000001')]; await docs.run(me.email);
  assert.ok(asked[0].system.includes(rule.WHEN));
  assert.equal((await api('GET', '/case-types')).data.guide, rule.GUIDE);
});
