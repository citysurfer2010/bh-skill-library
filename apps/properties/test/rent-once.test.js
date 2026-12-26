'use strict';
/** Reminder before a rent step: exactly once, changes after sending, outcomes of BH Versand, the protected text, list, preview and switch. Invented data only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./rent-fixture');
const { fx, tenancy, rent, switchOn, clock, me } = x;

const runner = require('../lib/rent-run');
const overview = require('../lib/rent-overview');
const settings = require('../lib/rent-settings');
const r = require('../lib/records');
const { all, one } = require('../lib/db');

before(x.setup);
after(x.teardown);
beforeEach(x.reset);

const tick = async () => { await x.confirmAll(); return runner.tick(); };
/** Another day, another run. */
const at = (iso) => { clock.set(iso); return tick(); };
const outcome = async (number, day = '2027-01-01') => (await tick()).results?.[`${number}:${day}`];

test('exactly once: later runs, a restart and parallel runs send nothing more', async () => {
  const a = tenancy();
  switchOn();
  await x.confirmAll();
  await Promise.all([runner.run('2026-12-05'), runner.run('2026-12-05')]);
  assert.equal(fx.sent.length, 1);
  require('../lib/db').closeDb();
  assert.equal((await at('2026-12-06T10:00:00Z')).results[`${a}:2027-01-01`], 'done');
  assert.equal(fx.sent.length, 1);
  assert.equal(all('SELECT * FROM rent_notice').length, 1);
});

test('amount or start changed after sending: a hint and an action, never a second e-mail', async () => {
  const amount = tenancy(); const day = tenancy();
  switchOn();
  await tick();
  assert.equal(fx.sent.length, 2);
  const step = (a) => r.list('term', { agreement: a }).items.find((t) => t.reason === 'step');
  r.update('term', step(amount).number, { amount_cents: 76000, version: step(amount).version }, me);
  r.update('term', step(day).number, { valid_from: '2027-02-01', version: step(day).version }, me);
  await at('2027-01-05T10:00:00Z');
  clock.set('2026-12-06T10:00:00Z');
  await runner.run('2026-12-06');
  assert.equal(fx.sent.length, 2);
  assert.ok(fx.tasks.filter((t) => t.title === 'Mieter über geänderte Staffel informieren').length >= 2);
  const list = await overview.list(me);
  assert.equal(list.changed.length, 2);
  assert.match(list.items.find((i) => i.agreement === amount).hint, /keine zweite E-Mail/);
});

test('a position added to a day already mailed gives a hint, not a second e-mail', async () => {
  const a = tenancy();
  switchOn();
  await tick();
  r.create('term', { agreement: a, ...rent(6000, '2027-01-01', 'step', 'parking') }, me);
  r.create('term', { agreement: a, ...rent(5000, '2024-01-01', 'initial', 'parking'), valid_to: '2026-12-31' }, me);
  clock.set('2026-12-06T10:00:00Z');
  assert.equal((await tick()).results[`${a}:2027-01-01`], 'blocked');
  assert.equal(fx.sent.length, 1);
});

test('failed is tried again next day, unclear and discarded never; no answer is asked again with the same key', async () => {
  const a = tenancy();
  switchOn();
  fx.answer = { state: 'failed', shipment: 'VS-0009', reason: 'Gmail lehnt ab' };
  assert.equal(await outcome(a), 'failed');
  assert.equal((await overview.list(me)).items[0].hint, 'Gmail lehnt ab');
  assert.equal(fx.tasks[0].url, '/dispatch/s/VS-0009');
  fx.answer = null; fx.dispatchDown = true;
  assert.equal((await at('2026-12-06T10:00:00Z')).results[`${a}:2027-01-01`], 'no_answer');
  fx.dispatchDown = false; fx.answer = { state: 'unclear', shipment: 'VS-0009' };
  assert.equal((await at('2026-12-07T10:00:00Z')).results[`${a}:2027-01-01`], 'unclear');
  const calls = fx.sent.length;
  assert.equal((await at('2026-12-08T10:00:00Z')).results[`${a}:2027-01-01`], 'taken');
  assert.equal(fx.sent.length, calls);
  // a person confirms it in BH Versand: the list takes that over
  fx.shipments['VS-0009'] = 'Versendet';
  assert.equal((await overview.list(me)).items[0].state, 'sent');
  const b = tenancy();
  fx.answer = { state: 'discarded', shipment: 'VS-0010' };
  assert.equal((await at('2026-12-09T10:00:00Z')).results[`${b}:2027-01-01`], 'discarded');
  assert.equal((await at('2026-12-10T10:00:00Z')).results[`${b}:2027-01-01`], 'taken');
});

test('the text is handed out only for a claimed stage, switched on and within the hours', async () => {
  const a = tenancy();
  const ask = async (headers = {}) => (await fx.t.call(`/api/external/rent-steps/notice?key=${a}:2027-01-01`, { headers: { 'x-act-as-secret': x.SECRET, 'x-act-as-email': x.ME, 'x-act-as-role': 'admin', ...headers } })).status;
  assert.equal(await ask(), 409, 'off');
  switchOn();
  assert.equal(await ask(), 409, 'not claimed: nobody can start a mail from outside');
  await x.confirmAll();
  require('../lib/rent-notices').claim(require('../lib/rent-steps').find(`${a}:2027-01-01`));
  assert.equal(await ask(), 200);
  assert.equal(await ask({ 'x-act-as-secret': 'falsch'.padEnd(48, 'x') }), 401);
  clock.set('2026-12-05T20:00:00Z');
  assert.equal(await ask(), 409, 'at night');
  assert.equal((await fx.t.call(`/api/rent-steps/notice?key=${a}:2027-01-01`, { as: x.ME, role: 'admin' })).status, 404, 'not for the page');
});

test('list and preview: planned day, the switch off said plainly, the next e-mail with real data', async () => {
  const a = tenancy({ steps: [rent(75000, '2027-03-01'), rent(80000, '2028-03-01')] });
  let list = await overview.list(me);
  assert.deepEqual([list.enabled, list.items.length, list.items[0].label], [false, 1, 'Wartet auf Bestätigung, geplant am 30.01.2027 (Schalter ist aus)']);
  switchOn(100);
  list = await overview.list(me);
  assert.equal(list.items[0].label, 'Wartet auf Bestätigung, geplant am 05.12.2026');
  await tick();
  list = await overview.list(me);
  assert.equal(list.items[0].label, 'Verschickt am 05.12.2026');
  const preview = await overview.preview({}, me);
  assert.equal(preview.key, `${a}:2027-03-01`);
  assert.match(preview.html, /<ul><li>Kaltmiete: bisher/);
  assert.deepEqual(preview.to, ['Erika Mustermann <erika.m@beispiel.de>']);
  await assert.rejects(overview.preview({ key: 'RA-9999:2027-03-01' }, me), /gibt es nicht/);
  assert.equal(fx.sent.length, 1, 'the preview sends nothing');
});

test('the switch: on only in the browser, a tool may switch off and set the days only while off', async () => {
  const ext = async (body) => {
    const res = await fx.t.call('/api/external/rent-steps/settings', { method: 'POST', body, headers: { 'x-act-as-secret': x.SECRET, 'x-act-as-email': x.ME, 'x-act-as-role': 'admin' } });
    return res.status;
  };
  assert.equal(await ext({ enabled: true }), 403);
  assert.equal(await ext({ lead_days: 20 }), 200);
  const web = async (body, role = 'admin') => (await fx.t.call('/api/rent-steps/settings', { as: x.ME, role, method: 'POST', body })).status;
  assert.equal(await web({ enabled: true }, 'user'), 403);
  for (const body of [{ lead_days: 0 }, { lead_days: 181 }, { lead_days: 1.5 }, { enabled: 'ja' }, { fremd: 1 }]) assert.equal(await web(body), 400, JSON.stringify(body));
  assert.equal(await web({ enabled: true }), 200);
  assert.deepEqual([settings.get().enabled_by, settings.get().lead_days], [x.ME, 20]);
  assert.equal(await ext({ lead_days: 60 }), 403);
  assert.equal(await ext({ enabled: false }), 200);
  assert.equal(one("SELECT value FROM settings WHERE key = 'enabled'").value, 'false');
});
