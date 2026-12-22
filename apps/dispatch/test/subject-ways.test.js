'use strict';
/** The case number in the subject, ways chosen by hand when a draft is created, and the small interface for other apps. Fakes only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, SECRET, setup, teardown, web, app, make, review, run, get, sent, reset, PERSON } = require('./fixture');
const rules = require('../lib/rules');

before(setup); after(teardown); beforeEach(reset);

test('Vorgangsnummer: immer am Ende in Klammern, nie doppelt, ohne Vorgang kein Zusatz', () => {
  assert.equal(rules.caseSubject('Nebenkostenabrechnung 2025', 'V000123'), 'Nebenkostenabrechnung 2025 [V000123]');
  assert.equal(rules.caseSubject('Nebenkostenabrechnung 2025 [V000123]', 'V000123'), 'Nebenkostenabrechnung 2025 [V000123]');
  assert.equal(rules.caseSubject('Zu v000123: Abrechnung', 'V000123'), 'Abrechnung [V000123]');
  assert.equal(rules.caseSubject('Abrechnung', ''), 'Abrechnung');
  assert.equal(rules.caseSubject('Abrechnung [V000001]', 'V000002', 'V000001'), 'Abrechnung [V000002]');
  assert.equal(rules.caseSubject('Abrechnung [V000001]', '', 'V000001'), 'Abrechnung');
  const long = rules.caseSubject('x'.repeat(200), 'V000123');
  assert.equal(long.length, 200);
  assert.ok(long.endsWith(' [V000123]'));
});

test('Beim Speichern und beim Senden steht die Nummer im Betreff', async () => {
  let s = await make({ subject: 'Abrechnung 2025', case_ref: 'V000001' });
  assert.equal(s.subject, 'Abrechnung 2025 [V000001]');
  s = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, subject: 'Neu' })).data;
  assert.equal(s.subject, 'Neu [V000001]');
  s = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, subject: s.subject })).data;
  assert.equal(s.subject, 'Neu [V000001]');
  await run([await review(s)]);
  assert.equal(sent('google_gmail_send')[0][1].subject, 'Neu [V000001]');
  assert.equal((await make({ subject: 'Ohne Vorgang' })).subject, 'Ohne Vorgang');
});

test('Weg beim Anlegen von Hand: schlägt die Regel über 250 € und heißt „Von Hand festgelegt“', async () => {
  const rule = await make({ amount_cents: 40000 });
  assert.deepEqual([!!rule.email_on, !!rule.post_on, rule.registered], [true, true, 'einwurf']);
  assert.match(rule.reason, /Nachzahlung über/);
  const only = (await app('/shipments', 'POST', { subject: 'Nur Mail', amount_cents: 40000, email_on: true, post_on: false, recipients: [PERSON] })).data;
  assert.deepEqual([!!only.email_on, !!only.post_on, only.reason], [true, false, 'Von Hand festgelegt']);
  const changed = (await web(`/api/shipments/${only.number}`, 'PATCH', { version: only.version, amount_cents: 90000 })).data;
  assert.equal(!!changed.post_on, false, 'stays as chosen');
  const post = await make({ email_on: false, post_on: true, registered: 'einschreiben' });
  assert.deepEqual([!!post.email_on, !!post.post_on, post.registered], [false, true, 'einschreiben']);
  const both = await make({ email_on: true, post_on: true, registered: 'none' });
  assert.deepEqual([!!both.email_on, !!both.post_on, both.registered], [true, true, 'none']);
  await run([await review(await get(only))]);
  assert.equal(sent('letterxpress_send_letter').length, 0);
});

test('Entwurf aus einer anderen App: Empfänger, Betreff, Text, Vorgang, ohne Anhang', async () => {
  const body = { subject: 'Rückfrage', body: 'Guten Tag', case_ref: 'V000001', external_key: 'cases:V000001:1', recipients: [{ contact: 'C000001' }] };
  const r = await app('/shipments', 'POST', body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([r.data.title, r.data.subject, r.data.status, r.data.recipients[0].email], ['Rückfrage', 'Rückfrage [V000001]', 'Entwurf', 'erika@beispiel.de']);
  const again = await app('/shipments', 'POST', body);
  assert.deepEqual([again.data.number, again.data.duplicate], [r.data.number, true]);
});

// regression: a second admin handing the same statement over made a second shipment of the same letter
test('Kennung aus BH Immobilien gilt für alle Admins, andere Kennungen je Person', async () => {
  const other = { 'x-act-as-secret': SECRET, 'x-act-as-email': 'zweite@beispiel.de', 'x-act-as-role': 'admin' };
  const as = async (body) => (await fx.t.call('/api/external/shipments', { method: 'POST', body, headers: other })).json();
  const body = (key) => ({ subject: 'Abrechnung', body: 'Guten Tag', external_key: key, recipients: [{ contact: 'C000001' }] });
  const statement = (await app('/shipments', 'POST', body('properties:NK-0001'))).data;
  const again = await as(body('properties:NK-0001'));
  assert.deepEqual([again.number, again.duplicate], [statement.number, true]);
  const mine = (await app('/shipments', 'POST', body('cases:V000001:9'))).data;
  assert.notEqual((await as(body('cases:V000001:9'))).number, mine.number);
});
