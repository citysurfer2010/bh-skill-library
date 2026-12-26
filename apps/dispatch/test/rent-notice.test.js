'use strict';
/** The one way without a click: the rent step reminder. Only a stage key from outside; text and recipients from BH Immobilien (faked). */
const fx_ = require('./fixture');
const http = require('node:http');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { fx, ME } = fx_;
const KEY = 'RA-0001:2027-01-01';
const notice = () => ({ key: KEY, agreement: 'RA-0001', sender: 'vera@beispiel.de', subject: 'Neue Miete ab 01.01.2027 (Mietverhältnis RA-0001)',
  body: 'Guten Tag,\n\n- **Gesamt:** 950,00 €', context: 'Musterstraße 3a, WE 1', unit_key: 'W1',
  recipients: [{ contact: 'C000001', name: 'Erika Mustermann', email: 'erika@beispiel.de' }, { contact: '', name: 'Max Muster', email: 'max@beispiel.de' }] });
let answer; let asked;
const props = http.createServer((req, res) => {
  asked.push([req.url, req.headers['x-act-as-email']]);
  const [status, data] = answer();
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
});

before(async () => {
  await new Promise((r) => props.listen(0, '127.0.0.1', r));
  process.env.BH_PROPERTIES_URL = `http://127.0.0.1:${props.address().port}`;
  await fx_.setup();
});
after(async () => { await fx_.teardown(); props.close(); });
let n = 0; let key;
beforeEach(() => {
  fx_.reset(); asked = []; n += 1; key = `RA-${String(n).padStart(4, '0')}:2027-01-01`;
  answer = () => [200, { ...notice(), key }];
});

const trigger = (body = { key }) => fx_.app('/rent-notices', 'POST', body);
const mails = () => fx_.sent('google_gmail_send');
const detail = async (number) => (await fx_.web(`/api/shipments/${number}`)).data;

test('one e-mail to all tenants from the mailbox of BH Immobilien, visible as a shipment with history, proof and DMS filing', async () => {
  const out = await trigger();
  assert.deepEqual([out.status, out.data.state], [200, 'sent']);
  await require('../lib/send').settled();
  assert.equal(mails().length, 1);
  const [, args, sender] = mails()[0];
  assert.deepEqual([sender, args.to, args.html], ['vera@beispiel.de', 'erika@beispiel.de, max@beispiel.de', true]);
  assert.match(args.body, /<li><strong>Gesamt:<\/strong> 950,00 €<\/li>/);
  assert.match(args.attachments[0].filename, /^Mietanpassung ab 01\.01\.2027 \(bhv[0-9a-f]{10}\)\.pdf$/);
  const s = await detail(out.data.shipment);
  assert.deepEqual([s.status, s.reviewed.by, s.post_on, s.deliveries.length], ['Versendet', 'Automatisch (Staffel-Erinnerung)', false, 1]);
  assert.ok(s.events.some((e) => e.text.startsWith('Ohne Klick freigegeben: Staffel-Erinnerung')));
  assert.ok(s.proof_ref);
});

test('asked again or twice at once: still one shipment and one e-mail', async () => {
  const [a, b] = await Promise.all([trigger(), trigger()]);
  const again = await trigger();
  assert.deepEqual([a.data.shipment, b.data.shipment, again.data.state], [again.data.shipment, again.data.shipment, 'sent']);
  assert.equal(mails().length, 1);
});

test('only the key counts: no text or recipients from the caller, no key, no app secret, switch off', async () => {
  assert.equal((await trigger({ key, body: 'eigener Text' })).status, 400);
  assert.equal((await trigger({ key: 'x' })).status, 400);
  assert.equal((await fx.t.call('/api/external/rent-notices', { method: 'POST', body: { key } })).status, 401);
  assert.equal((await fx_.web('/api/rent-notices', 'POST', { key })).status, 404);
  answer = () => [409, { error: 'Die Staffel-Erinnerung ist ausgeschaltet' }];
  const off = await trigger();
  assert.deepEqual([off.status, /ausgeschaltet/.test(off.data.error)], [502, true]);
  for (const broken of [{ key: 'RA-9999:2027-01-01' }, { recipients: [] }, { recipients: [{ name: 'X', email: '' }] }, { sender: '' }]) {
    answer = () => [200, { ...notice(), key, ...broken }];
    assert.equal((await trigger()).status, 502, JSON.stringify(broken));
  }
  assert.equal(mails().length, 0);
});

test('a certain failure is tried again, but not with other words; an unclear one and a discarded one never', async () => {
  fx.fail.google_gmail_send = { toolText: 'gmail.send Fehler 400: abgelehnt' };
  const first = await trigger();
  assert.equal(first.data.state, 'failed');
  answer = () => [200, { ...notice(), key, body: 'Anderer Text' }];
  assert.match((await trigger()).data.reason, /weicht/);
  answer = () => [200, { ...notice(), key }];
  fx.fail = {};
  assert.equal((await trigger()).data.state, 'sent');
  assert.equal(mails().length, 2);

  n += 1; key = `RA-${String(n).padStart(4, '0')}:2027-01-01`;
  fx.fail.google_gmail_send = new Error('Zeitüberschreitung');
  assert.equal((await trigger()).data.state, 'unclear');
  fx.fail = {};
  assert.equal((await trigger()).data.state, 'unclear');
  assert.equal(mails().length, 3);

  n += 1; key = `RA-${String(n).padStart(4, '0')}:2027-01-01`;
  fx.fail.google_gmail_send = { toolText: 'gmail.send Fehler 400: abgelehnt' };
  const failed = await trigger();
  assert.equal((await fx_.web(`/api/shipments/${failed.data.shipment}/discard`, 'POST', {})).status, 200);
  fx.fail = {};
  assert.equal((await trigger()).data.state, 'discarded');
  assert.equal(mails().length, 4);
});

test('tools can neither make such a shipment nor change or discard it; other shipments stay one e-mail per recipient', async () => {
  const made = await fx_.app('/shipments', 'POST', { title: 'Fremd', external_key: `auto-rent:${key}` });
  assert.equal(made.status, 403);
  fx.fail.google_gmail_send = { toolText: 'gmail.send Fehler 400: abgelehnt' };
  const { shipment } = (await trigger()).data;
  const s = await detail(shipment);
  assert.equal((await fx_.app(`/shipments/${shipment}`, 'PATCH', { version: s.version, body: 'anders' })).status, 403);
  assert.equal((await fx_.app(`/shipments/${shipment}/discard`, 'POST')).status, 403);
  assert.equal(asked[0][1], ME, 'BH Immobilien is asked for the caller');
  fx.fail = {};
  const usual = await fx_.ready({ recipients: notice().recipients.map(({ name, email }) => ({ name, email })) });
  await fx_.run([usual], ['email']);
  assert.equal((await detail(usual.number)).deliveries.length, 2);
});

test('sent by hand after correcting the address counts as sent, with the day it went', async () => {
  fx.fail.google_gmail_send = { toolText: 'gmail.send Fehler 400: abgelehnt' };
  const { shipment } = (await trigger()).data;
  fx.fail = {};
  const s = await detail(shipment);
  assert.equal((await fx_.web(`/api/shipments/${shipment}`, 'PATCH', { version: s.version, recipients: [{ name: 'Erika Mustermann', email: 'neu@beispiel.de' }] })).status, 200);
  const changed = await detail(shipment);
  assert.equal((await fx_.web(`/api/shipments/${shipment}/review`, 'POST', { version: changed.version, reviewed: true })).status, 200);
  const ready = await detail(shipment);
  assert.equal((await fx_.web('/api/send', 'POST', { items: [{ number: shipment, version: ready.version }], channels: ['email'] })).status, 200);
  await require('../lib/send').settled();
  const again = (await trigger()).data;
  assert.equal(again.state, 'sent');
  assert.match(again.sent_at, /^\d{4}-\d{2}-\d{2}T/);
});

test('another run under way: the reminder waits for it instead of failing', async () => {
  const other = await fx_.ready({ recipients: [{ name: 'Erika Mustermann', email: 'erika@beispiel.de' }] });
  let free; fx.hold = { tool: 'google_gmail_send', promise: new Promise((r) => { free = r; }) };
  const running = fx_.web('/api/send', 'POST', { items: [{ number: other.number, version: other.version }], channels: ['email'] });
  while (!require('../lib/send').busy()) await new Promise((r) => setTimeout(r, 20));
  const mine = trigger();
  await new Promise((r) => setTimeout(r, 200));
  fx.hold = null; free();
  assert.equal((await mine).data.state, 'sent');
  await running;
});
