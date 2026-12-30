'use strict';
/**
 * Day of receipt through the whole app: sending, „Versendet“, the 30-minute run and what the other apps refuse. BH Vorgänge and
 * BH Immobilien are one small fake with versions; nothing real is called. Data made up.
 */
const http = require('http');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, PERSON, setup, teardown, web, make, ready, review, run, reset } = require('./fixture');
const { enter } = require('../lib/receipt-entry');
const jobs = require('../lib/jobs');
const { getDb } = require('../lib/db');

const TYPES = [{ key: 'utility_statement', fields: ['send_method', 'sent_on', 'received_on'].map((key) => ({ key })), extra: {},
  statuses: [{ key: 'approved' }, { key: 'sent', after: ['approved'] }] }];
let cases; let statement; let writes; let down; let refuse;
const fake = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const url = req.url.replace('/api/external', ''); const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    await new Promise((r) => setTimeout(r, 5)); // slow enough for two writers to overlap
    const own = url.startsWith('/case') ? 'cases' : 'properties';
    if (down === true || down === own) return send(503, { error: 'nicht erreichbar' });
    if (url === '/case-types') return send(200, { types: TYPES });
    const target = url.startsWith('/cases/') ? cases : statement;
    if (url.endsWith('/comments') || url.endsWith('/links')) return send(200, {});
    if (req.method === 'GET') return send(200, target);
    writes.push([own, body]);
    const said = refuse[own]?.shift();
    if (said) return send(409, said);
    if (body.version !== target.version) return send(409, { error: 'geändert', code: 'version' });
    const { version, status, fields, ...rest } = body;
    Object.assign(target, rest, status ? { status } : {}, { version: version + 1 });
    if (fields) Object.assign(target.fields, fields);
    return send(200, target);
  });
});

before(async () => {
  await setup();
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  process.env.BH_CASES_URL = process.env.BH_PROPERTIES_URL = `http://127.0.0.1:${fake.address().port}`;
});
after(async () => { fake.close(); await teardown(); });
let seq = 0;
beforeEach((t) => {
  reset(); writes = []; down = false; refuse = {}; seq += 1;
  t.mock.method(console, 'error', () => {});
  cases = { number: 'V', type: 'utility_statement', status: 'approved', version: 1, fields: {} };
  statement = { version: 1, sent_on: null, received_on: null };
});

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const USER = { email: 'admin@beispiel.de' };
const linked = () => ({ case_ref: `V${String(seq).padStart(6, '0')}`, external_key: `properties:NK-${String(seq).padStart(4, '0')}` });
async function sendOne(over = {}) {
  const s = await ready({ ...linked(), ...over });
  statement.dispatch_ref = s.number;
  await run([s]);
  return s.number;
}
const history = (number, part) => getDb().prepare('SELECT e.text FROM events e JOIN shipments s ON s.id = e.shipment_id WHERE s.number = ?').all(number).filter((e) => e.text.includes(part)).length;
const age = (number, days) => getDb().prepare('UPDATE deliveries SET sent_at = ? WHERE shipment_id = (SELECT id FROM shipments WHERE number = ?)').run(new Date(Date.now() - days * 86_400_000).toISOString(), number);
const both = () => [cases.fields.received_on, statement.received_on];
const markSent = (number) => web(`/api/shipments/${number}/case/sent`, 'POST', {});

test('„Versendet“ trägt den Zugang in Vorgang und Abrechnung ein', async () => {
  down = true;
  const n = await sendOne();
  down = false;
  assert.equal((await markSent(n)).status, 200);
  assert.deepEqual(both(), [today(), today()]);
  assert.deepEqual([cases.status, statement.sent_on, statement.sent_via], ['sent', today(), 'email']);
});

test('Lauf alle 30 Minuten: normaler Brief wird nach drei Tagen eingetragen, das Archiv ist längst fertig', async () => {
  const n = await sendOne({ amount_cents: 100, recipients: [{ ...PERSON, email: '' }], post_on: true, registered: 'none' });
  assert.equal((await web(`/api/shipments/${n}`)).data.archive_state, 'done');
  assert.deepEqual(both(), [undefined, null]);
  age(n, 4); fx.job = { status: 'done', letters: [] };
  await jobs.tick();
  assert.ok(statement.received_on && statement.received_on < today());
  assert.equal(cases.fields.received_on, statement.received_on);
});

test('Lauf und „Versendet“ zugleich: nacheinander, kein Versionskonflikt', async () => {
  down = true;
  const n = await sendOne();
  down = false;
  const [, marked] = await Promise.all([enter(n, USER), markSent(n)]);
  assert.equal(marked.status, 200);
  assert.deepEqual(both(), [today(), today()]);
  assert.equal(writes.filter(([app]) => app === 'properties').length, 1);
});

test('Mehrere Empfänger, einer scheitert: ein Eintrag je Ziel', async () => {
  let mails = 0;
  fx.fail.google_gmail_send = () => ((mails += 1) === 1 ? { toolText: 'Error: invalid recipient' } : null);
  await sendOne({ recipients: [PERSON, { ...PERSON, name: 'Max Muster', email: 'max@beispiel.de' }] });
  assert.deepEqual(both(), [today(), today()]);
  assert.equal(writes.length, 2);
});

test('Storniert, ersetzt oder andere Sendung: weder Vorgang noch Abrechnung', async () => {
  for (const over of [{ cancel_reason: 'Beispiel' }, { superseded: true }, { dispatch_ref: 'VS-9999' }]) {
    seq += 1; down = true;
    const n = await sendOne();
    down = false; Object.assign(statement, over); writes = [];
    await enter(n, USER, { asked: true });
    assert.deepEqual(writes, [], JSON.stringify(over));
    delete statement.cancel_reason; delete statement.superseded;
  }
});

test('BH Immobilien nicht erreichbar: der Vorgang wartet auf den nächsten Lauf', async () => {
  down = 'properties';
  const n = await sendOne();
  assert.deepEqual(writes, []);
  down = false;
  await jobs.tick();
  assert.deepEqual(both(), [today(), today()]);
  assert.equal(history(n, 'Zugang am'), 2);
});

test('409 „neuere Fassung“ und Ablehnung im Vorgang sind endgültig, eine alte Version nicht', async () => {
  const no = { error: 'Es gibt eine neuere Fassung' }; const old = { error: 'geändert', code: 'version' };
  refuse = { cases: [no, no], properties: [no, no] };
  const n = await sendOne();
  await enter(n, USER);
  assert.equal(writes.length, 2, 'asked once per app, not again');
  seq += 1; writes = []; refuse = { cases: [old], properties: [old] };
  const m = await sendOne();
  await enter(m, USER);
  assert.equal(writes.length, 4);
  assert.deepEqual(both(), [today(), today()]);
});

test('Geleertes Datum bleibt leer, auch „Versendet am“ kommt nicht wieder', async () => {
  const n = await sendOne();
  Object.assign(statement, { sent_on: null, sent_via: null, received_on: null }); cases.fields = {}; writes = [];
  await enter(n, USER, { asked: true });
  assert.deepEqual(writes, []);
});

test('Zugang läge vor „Versendet am“: steht einmal im Verlauf', async () => {
  cases.fields = { sent_on: '2999-01-01' }; statement.sent_on = '2999-01-01';
  const n = await sendOne();
  await enter(n, USER, { asked: true });
  await enter(n, USER, { asked: true });
  assert.equal(history(n, 'er läge vor „Versendet am“'), 2, 'once for the case, once for the statement');
  assert.deepEqual(both(), [undefined, null]);
});

test('Angehaltener Brief: „gesendet am“ ist erst der Tag, an dem er losgeht', async () => {
  fx.sendStatus = 'hold';
  const s = await review(await make({ recipients: [{ ...PERSON, email: '' }], post_on: true, registered: 'none', ...linked() }));
  statement.dispatch_ref = s.number;
  await run([s]);
  age(s.number, 10); fx.job = { status: 'queue', letters: [] };
  await jobs.tick();
  const [d] = (await web(`/api/shipments/${s.number}`)).data.deliveries;
  assert.deepEqual([d.state, d.sent_at.slice(0, 10)], ['gesendet', new Date().toISOString().slice(0, 10)]);
  assert.deepEqual(both(), [undefined, null], 'three days from now, not from the day it was held');
});
