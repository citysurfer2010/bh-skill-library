'use strict';
/** Letters go to BH Versand (never sent here); mails are found by the case number in the subject, read only, one search per person. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const gateway = require('../lib/gateway');
const cases = require('../lib/cases');
const people = require('../lib/people');
const mail = require('../lib/mail');
const jobs = require('../lib/jobs');
const view = require('../lib/view');
const query = require('../lib/query');
const { load } = require('../lib/access');
const { closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
let inbox = []; const searches = [];
gateway.setRpc(async (email, method, params) => {
  searches.push({ email, method, name: params.name, query: params.arguments.query });
  const lines = inbox.map((m) => `ID: ${m.id} | Von: ${m.from} | Betreff: ${m.subject} | Mon, 21 Dec 2026 10:00:00 +0100 | Thread: t-${m.id}\n   snippet`);
  return { content: [{ type: 'text', text: lines.length ? `${lines.length} Nachricht(en) gefunden:\n\n${lines.join('\n')}` : 'Keine Nachrichten gefunden.' }] };
});
let stubs; let t;
before(async () => {
  stubs = await startStubs((c) => (c.path === '/shipments' && c.method === 'POST' ? { number: 'VS-0007' } : null));
  t = await startApp();
  people.remember({ email: me.email, name: 'Erika Mustermann', role: 'admin' });
});
after(async () => { await t.close(); await stubs.close(); closeDb(); gateway.setRpc(null); });

const make = (extra = {}) => cases.create({ title: 'Kündigung Muster', type: 'termination', assignee_kind: 'me', checklist: false, fields: { tenant: { ref: 'C000001', label: 'Erika Mustermann' } }, ...extra }, me);
const tool = async (url, method = 'GET', body) => (await t.call(`/api/external${url}`, { method, body, headers: { 'x-act-as-secret': stubs.secret, 'x-act-as-email': me.email, 'x-act-as-role': 'admin' } })).json();

test('subject suggestion: the number once at the end; a private case keeps its title to itself', async () => {
  const c = make();
  assert.equal((await tool(`/cases/${c.number}/subject`)).subject, `Kündigung Ihrer Wohnung [${c.number}]`);
  assert.equal((await tool(`/cases/${c.number}/subject?text=Frage%20[${c.number}]`)).subject, `Frage [${c.number}]`);
  const p = make({ type: 'other', title: 'Geheim', private: true, fields: {} });
  assert.equal((await tool(`/cases/${p.number}/subject`)).subject, `Allgemein [${p.number}]`);
});

test('"Schreiben" makes a shipment in BH Versand with recipient, subject and case; nothing is sent', async () => {
  const c = make({ links: [{ kind: 'unit', ref: 'musterstr-3a', label: 'Musterstraße 3a' }] });
  const out = await tool(`/cases/${c.number}/letters`, 'POST', { recipient: { contact: 'C000001' } });
  assert.deepEqual(out, { number: 'VS-0007', url: '/dispatch/s/VS-0007', subject: `Kündigung Ihrer Wohnung [${c.number}]` });
  const made = stubs.calls.at(-1);
  assert.deepEqual([made.method, made.path, made.body.case_ref, made.body.kind, made.body.unit_key, made.body.recipients[0].contact], ['POST', '/shipments', c.number, 'Kündigung', 'musterstr-3a', 'C000001']);
  assert.ok(!stubs.calls.some((x) => /send|preview/.test(x.path)));
  assert.ok(view.detail(load(c.number, me), me).events.some((e) => e.kind === 'letter' && e.text.includes('VS-0007')));
  assert.match((await tool(`/cases/${c.number}/letters`, 'POST', {})).error, /Empfänger/);
  const keep = process.env.BH_DISPATCH_URL; process.env.BH_DISPATCH_URL = 'http://127.0.0.1:9';
  assert.equal((await tool(`/cases/${c.number}/letters`, 'POST', { recipient: { name: 'x' } })).error, 'BH Versand ist gerade nicht erreichbar');
  process.env.BH_DISPATCH_URL = keep;
});

test('mails of a case: only subjects with exactly this number, cached, with a link', async () => {
  const c = make(); searches.length = 0;
  inbox = [{ id: 'a1', from: 'mieter@beispiel.de', subject: `Re: Kündigung [${c.number}]` }, { id: 'a2', from: 'x@beispiel.de', subject: `Frage zu ${c.number} bitte` }, { id: 'a3', from: 'x@beispiel.de', subject: `Alt [${c.number}9]` }, { id: 'a4', from: 'x@beispiel.de', subject: 'ohne' }];
  const out = await mail.list(c.number, me);
  assert.deepEqual(out.items.map((m) => m.id), ['a1', 'a2']);
  assert.match(out.items[0].url, /^https:\/\/mail\.google\.com\/.*#all\/a1$/);
  await mail.list(c.number, me);
  assert.equal(searches.length, 1);
  assert.deepEqual([searches[0].email, searches[0].name, searches[0].query], [me.email, 'google_gmail_search', `subject:${c.number}`]);
  assert.equal(load(c.number, me).status, 'received', 'a mail changes nothing');
});

test('new reply: one search per person over the open cases; the mark goes when the case is opened in the browser', async () => {
  const c = make(); const other = make(); searches.length = 0; inbox = [{ id: 'b1', from: 'mieter@beispiel.de', subject: `Re: [${c.number}]` }];
  await jobs.run();
  assert.equal(searches.length, 1);
  assert.match(searches[0].query, /^-from:me newer_than:\d+d \{(subject:V\d{6} ?)+\}$/);
  assert.ok(searches[0].query.includes(c.number) && searches[0].query.includes(other.number));
  const brief = (n) => query.list({}, me).items.find((x) => x.number === n);
  assert.equal(brief(c.number).new_reply, true); assert.equal(brief(other.number).new_reply, false);
  await tool(`/cases/${c.number}/mails`);
  assert.equal(brief(c.number).new_reply, true, 'a tool does not read it for the person');
  await t.call(`/api/cases/${c.number}/mails`, { as: me.email, role: 'admin' });
  assert.equal(brief(c.number).new_reply, false);
  await jobs.run();
  assert.equal(brief(c.number).new_reply, false, 'the same mail is not new again');
});

test('a gateway that fails is said plainly and stops nothing', async () => {
  const c = make(); inbox = [];
  gateway.setRpc(async () => { throw new Error('Google ist nicht verbunden'); });
  await assert.rejects(mail.list(c.number, me), /E-Mails sind gerade nicht abrufbar/);
  await jobs.run();
});
