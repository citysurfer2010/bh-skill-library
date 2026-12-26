'use strict';
/** Only what a person entered or confirmed is mailed; unclear data stops it; failures and later deviations reach a person. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./rent-fixture');
const { fx, tenancy, rent, switchOn, clock, me, CONTACTS } = x;

const runner = require('../lib/rent-run');
const overview = require('../lib/rent-overview');
const r = require('../lib/records');
const { all, run } = require('../lib/db');

before(x.setup);
after(x.teardown);
beforeEach(x.reset);

const tool = { email: x.ME, via: 'api' };
const on = (day) => { clock.set(`${day}T10:00:00Z`); return runner.tick(); };
const result = async (number, day = '2026-12-05') => (await on(day)).results[`${number}:2027-01-01`];
const codes = () => all('SELECT code FROM rent_action ORDER BY rowid').map((a) => a.code);
const termOf = (agreement, reason = 'step') => r.list('term', { agreement }).items.find((t) => t.reason === reason && t.kind === 'cold_rent');
const change = (object, number, body, actor = me) => r.update(object, number, { ...body, version: r.get(object, number).version }, actor);
const item = async (agreement) => (await overview.list(me)).items.find((i) => i.agreement === agreement);
const web = (body, headers) => fx.t.call(headers ? '/api/external/rent-steps/confirm' : '/api/rent-steps/confirm', { method: 'POST', body, ...(headers ? { headers } : { as: x.ME, role: 'admin' }) });

test('each reason has its own action: first the account is missing, then the outcome is unclear', async () => {
  const a = tenancy({ account: false });
  switchOn();
  assert.equal(await result(a), 'no_account');
  const bank = r.list('bank_account', {}).items[0]?.number || x.make('bank_account', { label: 'Neu', holder: 'Vera Vermieterin', iban: 'DE89370400440532013000', kind: 'current', valid_from: '2024-01-01' });
  x.make('account_assignment', { purpose: 'rent', agreement: a, bank_account: bank });
  fx.answer = { state: 'unclear', shipment: 'VS-0001' };
  await x.confirmAll();
  assert.equal(await result(a, '2026-12-06'), 'unclear');
  assert.deepEqual(codes(), ['no_account', 'unclear']);
  assert.equal(new Set(fx.cases.map((c) => c.external_key)).size, 2);
});

test('nothing goes out unconfirmed; a tool cannot confirm; an action 14 days before the planned day', async () => {
  const a = tenancy({ steps: [rent(75000, '2027-03-01')] });
  switchOn();
  await runner.run('2027-01-15');
  assert.deepEqual(codes(), [], '15 days before the planned day 30.01.2027');
  await runner.run('2027-01-16');
  assert.equal(codes().length, 1);
  assert.equal(fx.tasks[0].title, 'Staffel-Erinnerung bestätigen');
  assert.match(fx.tasks[0].url, /\/properties\/rent-steps\?step=RA-/);
  clock.set('2027-02-05T10:00:00Z');
  assert.equal((await runner.tick()).results[`${a}:2027-03-01`], 'confirm');
  assert.equal(fx.sent.length, 0);
  const seen = await item(a);
  assert.deepEqual([seen.to, seen.total_cents, /^Wartet auf Bestätigung/.test(seen.label)], [['erika.m@beispiel.de'], 95000, true]);
  const body = { items: [{ key: seen.key, fingerprint: seen.confirm }] };
  assert.equal((await web(body, { 'x-act-as-secret': x.SECRET, 'x-act-as-email': x.ME, 'x-act-as-role': 'admin' })).status, 404, 'no way for tools');
  assert.equal((await web({ items: [] })).status, 400);
  assert.equal((await web(body)).status, 200);
  assert.equal((await on('2027-02-06')).results[`${a}:2027-03-01`], 'sent');
});

test('the fingerprint stays the same from day to day', async () => {
  const a = tenancy();
  const first = (await item(a)).confirm;
  clock.set('2026-12-20T10:00:00Z');
  assert.equal((await item(a)).confirm, first);
});

test('„Alle geprüft“ confirms all shown at once, or none when one has changed since: 409', async () => {
  const a = tenancy(); const b = tenancy();
  switchOn();
  const shown = (await overview.list(me)).items.map((i) => ({ key: i.key, fingerprint: i.confirm }));
  assert.equal(shown.length, 2);
  change('term', termOf(b).number, { amount_cents: 76000 });
  assert.equal((await web({ items: shown })).status, 409);
  assert.equal(all('SELECT * FROM rent_confirm').length, 0);
  const fresh = (await overview.list(me)).items.map((i) => ({ key: i.key, fingerprint: i.confirm }));
  assert.equal((await web({ items: fresh })).status, 200);
  const { results } = await on('2026-12-05');
  assert.deepEqual([results[`${a}:2027-01-01`], results[`${b}:2027-01-01`]], ['sent', 'sent']);
});

test('BH Kontakte readable again: the note is gone and the confirmation shows first', async () => {
  const a = tenancy();
  switchOn();
  fx.contactsDown = true;
  await result(a);
  assert.match((await item(a)).label, /ohne Erfolg/);
  fx.contactsDown = false;
  assert.match((await item(a)).label, /^Wartet auf Bestätigung/);
  assert.equal(all('SELECT * FROM rent_attempt').length, 0);
});

test('last day: nothing for a sent stage or a tenancy given notice, no code words in the message', async () => {
  const sent = tenancy();
  switchOn();
  await x.confirmAll();
  await on('2026-12-05');
  change('term', termOf(sent).number, { amount_cents: 76000 });
  tenancy({ more: { terminated_on: '2026-11-01' } });
  const open = tenancy();
  await on('2026-12-31');
  assert.equal(codes().filter((c) => c === 'last_day').length, 1);
  const task = fx.tasks.find((t) => t.title.startsWith('Heute letzter Tag'));
  assert.ok(task.title && !/confirm|blocked|taken|sent/.test(task.detail), task.detail);
  assert.ok(open);
});

test('an archived contact, two rent accounts or no rent the day before stop the mail', async () => {
  const gone = tenancy();
  const two = tenancy();
  const second = x.make('bank_account', { label: 'Zweites', holder: 'Vera Vermieterin', iban: 'DE02500105170137075030', kind: 'current', valid_from: '2024-01-01' });
  x.make('account_assignment', { purpose: 'rent', agreement: two, bank_account: second });
  const gap = tenancy({ terms: [{ ...rent(70000, '2024-01-01', 'initial'), valid_to: '2026-10-31' }, rent(75000, '2027-01-01')] });
  switchOn();
  CONTACTS.C000001.archived = true;
  try { assert.equal(await result(gone), 'contact_archived'); } finally { delete CONTACTS.C000001.archived; }
  clock.set('2026-12-05T10:00:00Z');
  const { results } = await runner.run('2026-12-06');
  assert.equal(results[`${two}:2027-01-01`], 'two_accounts');
  assert.equal(results[`${gap}:2027-01-01`], 'blocked');
  assert.match((await item(gap)).hint, /Am Tag vor dem 01\.01\.2027 gilt kein bisheriger Betrag/);
  assert.ok(fx.sent.every((m) => !/bisher 0,00/.test(m.body)));
});

test('drafts do not appear; a tenant leaving before the step is not written to; without an owner the account holder signs', async () => {
  const draft = tenancy({ more: { draft: true } });
  const a = tenancy({ tenants: ['C000001', 'C000002'] });
  const leaving = r.list('agreement_party', { agreement: a }).items.find((p) => p.contact_ref === 'C000002');
  change('agreement_party', leaving.number, { valid_to: '2026-12-31' });
  switchOn();
  await x.confirmAll();
  const { results } = await on('2026-12-05');
  assert.equal(results[`${draft}:2027-01-01`], undefined);
  assert.equal(await item(draft), undefined);
  assert.equal(codes().length, 0);
  assert.deepEqual(fx.sent[0].recipients.map((p) => p.contact), ['C000001']);
  assert.ok(fx.sent[0].body.endsWith('Mit freundlichen Grüßen\nVera Vermieterin'));
});

test('BH Versand away: shown in the list, an action after two days, and always on the last day', async () => {
  const a = tenancy();
  switchOn();
  await x.confirmAll();
  fx.dispatchDown = true;
  assert.equal(await result(a), 'no_answer');
  assert.equal(codes().length, 0);
  assert.match((await item(a)).label, /Noch nicht verschickt: Versuch am 05\.12\.2026/);
  await on('2026-12-06');
  assert.equal(codes().length, 0);
  await on('2026-12-07');
  assert.deepEqual(codes(), ['unreachable']);
  await on('2026-12-31');
  assert.deepEqual(codes(), ['unreachable', 'last_day']);
});

test('BH Kontakte away from seven days before the start: an action at once', async () => {
  const a = tenancy();
  switchOn();
  fx.contactsDown = true;
  assert.equal(await result(a, '2026-12-27'), 'contacts');
  assert.deepEqual(codes(), ['unreachable']);
});

test('another total or account after sending: hint and action', async () => {
  const total = tenancy(); const account = tenancy();
  switchOn();
  await x.confirmAll();
  await on('2026-12-05');
  assert.equal(fx.sent.length, 2);
  r.create('term', { agreement: total, ...rent(20000, '2027-01-01', 'agreement', 'service_advance') }, me);
  const other = x.make('bank_account', { label: 'Neu 2', holder: 'Vera Vermieterin', iban: 'DE02100500000054540402', kind: 'current', valid_from: '2024-01-01' });
  x.make('account_assignment', { purpose: 'rent', agreement: account, bank_account: other, valid_from: '2027-01-01' });
  await on('2026-12-06');
  assert.deepEqual(codes(), ['mismatch', 'mismatch']);
  assert.match((await item(total)).hint, /anderer Gesamtbetrag oder ein anderes Mietkonto|ein anderer Gesamtbetrag/);
  assert.equal(fx.sent.length, 2);
});

test('a step removed while the answer is missing is reported; the send day comes from BH Versand', async () => {
  const a = tenancy(); const b = tenancy();
  switchOn();
  await x.confirmAll();
  fx.answer = { state: 'sent', shipment: 'VS-0001', sent_at: '2026-12-03T09:00:00.000Z' };
  await on('2026-12-05');
  assert.equal((await item(a)).label, 'Verschickt am 03.12.2026');
  run("UPDATE rent_notice SET state = 'sending' WHERE agreement = (SELECT id FROM agreement WHERE number = ?)", b);
  change('term', termOf(b).number, { valid_from: '2027-03-01' });
  await on('2026-12-06');
  assert.ok(codes().includes('changed'));
});

test('switching on says what goes out, counted with the typed lead time', async () => {
  const a = tenancy({ steps: [rent(75000, '2027-03-01')] });
  assert.deepEqual((await overview.list(me)).next_run, { when: 'heute', items: [] });
  await x.confirmAll();
  assert.deepEqual((await overview.list(me, { lead_days: '90' })).next_run.items, [`${a} ab 01.03.2027`]);
  clock.set('2026-12-05T18:30:00Z');
  assert.equal((await overview.list(me)).next_run.when, 'morgen');
});
