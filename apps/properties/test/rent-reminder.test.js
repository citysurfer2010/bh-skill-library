'use strict';
/** Reminder before a rent step: every rule of BUSINESS_LOGIC.md, with a set clock and a faked BH Versand. Invented data only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./rent-fixture');
const { fx, tenancy, rent, switchOn, clock, me } = x;

const runner = require('../lib/rent-run');
const overview = require('../lib/rent-overview');
const settings = require('../lib/rent-settings');
const r = require('../lib/records');

before(x.setup);
after(x.teardown);
beforeEach(x.reset);

const tick = async () => { await x.confirmAll(); return runner.tick(); };
/** Another day, another run. */
const at = (iso) => { clock.set(iso); return tick(); };
const outcome = async (number, day = '2027-01-01') => (await tick()).results?.[`${number}:${day}`];

test('off after the rollout: nothing is sent and no action is made', async () => {
  tenancy();
  assert.deepEqual(settings.get(), { enabled: false, lead_days: 30, enabled_by: '', enabled_at: null, last_run_on: null });
  assert.deepEqual(await tick(), { skipped: 'off' });
  assert.equal(fx.sent.length + fx.cases.length, 0);
});

test('30 days before, one e-mail to all tenants with old and new amounts, account, purpose and number in the subject', async () => {
  const number = tenancy({ tenants: ['C000001', 'C000002'] });
  switchOn();
  clock.set('2026-12-01T10:00:00Z');
  assert.deepEqual((await tick()).results, {}, '31 days before');
  assert.deepEqual((await at('2026-12-02T10:00:00Z')).results, { [`${number}:2027-01-01`]: 'sent' });
  assert.equal(fx.sent.length, 1);
  const mail = fx.sent[0];
  assert.equal(mail.sender, x.ME);
  assert.equal(mail.subject, `Neue Miete ab 01.01.2027 (Mietverhältnis ${number})`);
  assert.deepEqual(mail.recipients.map((p) => p.email), ['erika.m@beispiel.de', 'max@beispiel.de']);
  const body = mail.body.replace(/\u00a0/g, ' ');
  const unit = /für (Musterstraße 3a, WE \d+)\./.exec(body)?.[1];
  assert.ok(unit, body);
  for (const part of ['Sehr geehrte Frau Mustermann, sehr geehrter Herr Mustermann,', `gilt ab dem **01.01.2027** eine neue Kaltmiete von **750,00 €** für ${unit}.`,
    '- Kaltmiete: bisher 700,00 €, neu 750,00 €', '- Betriebskosten-Vorauszahlung: bisher 150,00 €, neu 150,00 €', '- Heizkosten-Vorauszahlung: bisher 50,00 €, neu 50,00 €',
    '**Gesamt monatlich: bisher 900,00 €, neu 950,00 €**', 'Dauerauftrag zum **01.01.2027** auf **950,00 €**', '- IBAN: DE89 3704 0044 0532 0130 00', '- Kontoinhaber: Vera Vermieterin',
    `- Verwendungszweck: Miete ${unit}, Mustermann und Mustermann`, 'Vielen Dank.']) assert.ok(body.includes(part), `${part}\n---\n${body}`);
});

test('parking and surcharges of the same day are part of the one e-mail; an index increase or an unchanged amount triggers nothing', async () => {
  const both = tenancy({ terms: [rent(70000, '2024-01-01', 'initial'), rent(15000, '2024-01-01', 'initial', 'service_advance'), rent(5000, '2024-01-01', 'initial', 'heating_advance'),
    rent(5000, '2024-01-01', 'initial', 'parking'), rent(75000, '2027-01-01'), rent(6000, '2027-01-01', 'step', 'parking')] });
  tenancy({ steps: [rent(75000, '2027-01-01', 'index')] });
  tenancy({ steps: [rent(70000, '2027-01-01')] });
  switchOn();
  assert.deepEqual((await tick()).results, { [`${both}:2027-01-01`]: 'sent' });
  const body = fx.sent[0].body.replace(/\u00a0/g, ' ');
  assert.match(body, /eine neue Stellplatzmiete von \*\*60,00 €\*\*/);
  assert.match(body, /- Stellplatz: bisher 50,00 €, neu 60,00 €/);
  assert.match(body, /neu 1\.010,00 €/);
});

test('once a day between 9 and 18 o’clock Berlin; a late entry goes at the next run, never on or after the start', async () => {
  switchOn();
  tenancy();
  for (const [time, skipped] of [['2026-12-05T07:59:00Z', 'window'], ['2026-12-05T17:00:00Z', 'window']]) assert.deepEqual(await at(time), { skipped });
  assert.equal((await at('2026-12-05T08:00:00Z')).results !== undefined, true);
  const late = tenancy();
  assert.deepEqual(await at('2026-12-05T12:00:00Z'), { skipped: 'done_today' });
  assert.equal((await at('2026-12-31T10:00:00Z')).results[`${late}:2027-01-01`], 'sent');
  tenancy();
  assert.deepEqual((await at('2027-01-01T10:00:00Z')).results, {});
});

test('no e-mail for a draft, a tenancy ending before the step or a notice given before it', async () => {
  tenancy({ more: { draft: true } });
  const ended = tenancy();
  r.update('agreement', ended, { end_on: '2026-12-31', version: r.get('agreement', ended).version }, me);
  const noticed = tenancy({ more: { terminated_on: '2026-11-01' } });
  switchOn();
  const results = (await tick()).results;
  assert.ok(!results[`${ended}:2027-01-01`]);
  assert.equal(results[`${noticed}:2027-01-01`], 'blocked');
  assert.equal(fx.sent.length, 0);
});

test('§ 557a: a step within a year of the rent before, or an earlier step that broke the rule, gives a hint instead', async () => {
  const early = tenancy({ steps: [rent(75000, '2026-12-31', 'agreement'), rent(80000, '2027-01-01')] });
  const before_ = tenancy({ steps: [rent(75000, '2024-06-01'), rent(80000, '2027-01-01')] });
  const exact = tenancy({ steps: [rent(75000, '2026-01-01'), rent(80000, '2027-01-01')] });
  switchOn();
  const results = (await tick()).results;
  assert.deepEqual([early, before_, exact].map((a) => results[`${a}:2027-01-01`]), ['blocked', 'blocked', 'sent']);
  assert.equal(fx.sent.length, 1);
  assert.deepEqual(fx.tasks.map((t) => [t.title, /§ 557a/.test(t.detail)]), [['Staffel prüfen', true], ['Staffel prüfen', true]]);
});

test('a step without a rent before it is not mailed', async () => {
  const a = tenancy({ terms: [rent(70000, '2027-01-01')] });
  switchOn();
  assert.equal(await outcome(a), 'blocked');
});

test('nobody with an e-mail: no dispatch, one action „Brief schicken“; a missing rent account: a hint', async () => {
  const letter = tenancy({ tenants: ['C000003'] });
  const account = tenancy({ account: false });
  switchOn();
  const results = (await tick()).results;
  assert.deepEqual([results[`${letter}:2027-01-01`], results[`${account}:2027-01-01`]], ['no_email', 'no_account']);
  await at('2026-12-06T10:00:00Z');
  assert.equal(fx.sent.length, 0);
  assert.equal(fx.cases.length, 2, 'once per stage and reason');
  const task = fx.tasks.find((t) => t.title === 'Brief schicken');
  assert.deepEqual([task.kind, task.url], ['link', '/dispatch/new?contact=C000003']);
  const items = (await overview.list(me)).items;
  assert.match(items.find((i) => i.agreement === account).hint, /Mietkonto/);
  assert.equal(items.find((i) => i.agreement === letter).case_ref.length, 7);
});

test('BH Kontakte away: nothing is sent and no action, the next run tries again', async () => {
  const a = tenancy();
  switchOn();
  fx.contactsDown = true;
  assert.equal(await outcome(a), 'contacts');
  assert.equal(fx.cases.length, 0);
  fx.contactsDown = false;
  assert.equal((await at('2026-12-06T10:00:00Z')).results[`${a}:2027-01-01`], 'sent');
});
