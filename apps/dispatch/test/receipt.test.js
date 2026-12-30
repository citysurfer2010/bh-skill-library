'use strict';
/** Day of receipt: the rule and where it is entered. A real database in a throwaway folder, the other apps are a fake fetch. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const dir = fs.mkdtempSync(path.join(process.env.TEST_TMP || os.tmpdir(), 'receipt-'));
process.env.DATA_DIR = dir;
process.env.BH_ACT_AS_FILE = path.join(dir, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'x'.repeat(48));
process.env.BH_CASES_URL = 'http://cases.beispiel.de';
process.env.BH_PROPERTIES_URL = 'http://properties.beispiel.de';

const { receivedOn } = require('../lib/receipt');
const { enter } = require('../lib/receipt-entry');
const { getDb, closeDb } = require('../lib/db');

const field = (key) => ({ key });
const TYPES = [
  { key: 'utility_statement', fields: [field('sent_on'), field('received_on')], extra: { letter_kind: 'Nebenkostenabrechnung' } },
  { key: 'termination', fields: [field('received_on'), field('confirmed_on')], extra: {} },
  { key: 'utility_objection', fields: [field('received_on'), field('answered_on')], extra: {} },
];
let cases; let statement; let writes; let down;
const realFetch = global.fetch;
global.fetch = async (url, { method, body }) => {
  if (down) throw new Error('down');
  const u = new URL(url); const route = u.pathname.replace('/api/external', '');
  const data = body ? JSON.parse(body) : null;
  if (method !== 'GET') writes.push([method, route, data]);
  let out = { types: TYPES };
  if (route.startsWith('/cases/')) out = cases;
  if (route.startsWith('/records/utility_statement/')) out = statement;
  if (route.endsWith('/delivery')) Object.assign(statement, data);
  if (method === 'PATCH') Object.assign(cases.fields, data.fields);
  return { ok: true, status: 200, json: async () => out };
};
after(() => { global.fetch = realFetch; closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  down = false; writes = [];
  cases = { type: 'utility_statement', version: 3, fields: {} };
  statement = { version: 1, sent_on: null, received_on: null };
});

const way = (channel, over = {}) => ({ channel, state: 'gesendet', registered: 'none', sent_at: '2026-03-02T10:00:00Z', delivered_at: null, ...over });
const NOW = new Date('2026-03-02T12:00:00Z');
let seq = 0;
function shipment(ways, over = {}) {
  seq += 1;
  const number = `VS-${String(seq).padStart(4, '0')}`;
  const s = { number, title: 'NKA', kind: 'Nebenkostenabrechnung', subject: 'NKA', case_ref: 'V000001', external_key: `properties:NK-${String(seq).padStart(4, '0')}:L2`, created_by: 'admin@beispiel.de', created_at: 'x', updated_at: 'x', ...over };
  const id = getDb().prepare(`INSERT INTO shipments (${Object.keys(s).join(', ')}) VALUES (${Object.keys(s).map(() => '?').join(', ')})`).run(...Object.values(s)).lastInsertRowid;
  ways.forEach((w, i) => getDb().prepare('INSERT INTO deliveries (shipment_id, recipient_id, channel, registered, state, token, sent_at, delivered_at, actor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, i + 1, w.channel, w.registered, w.state, `t${seq}-${i}`, w.sent_at, w.delivered_at, 'admin@beispiel.de', 'x', 'x'));
  statement.dispatch_ref = number;
  return number;
}
const go = (number, now = NOW, asked = false) => enter(number, { email: 'admin@beispiel.de' }, { now, asked });
const events = (number) => getDb().prepare('SELECT e.text FROM events e JOIN shipments s ON s.id = e.shipment_id WHERE s.number = ?').all(number).map((e) => e.text);

test('Regel: E-Mail am Versandtag (Berliner Zeit)', () => {
  assert.equal(receivedOn([way('email', { sent_at: '2026-03-01T23:30:00Z' })], '2026-03-02'), '2026-03-02');
});

test('Regel: Einschreiben erst nach der Zustellung', () => {
  const sent = way('post', { registered: 'einwurf' });
  assert.equal(receivedOn([sent], '2026-04-01'), '');
  assert.equal(receivedOn([{ ...sent, state: 'zugestellt', delivered_at: '2026-03-05T09:00:00Z' }], '2026-04-01'), '2026-03-05');
});

test('Regel: normaler Brief nach drei Tagen, vorher nichts', () => {
  assert.equal(receivedOn([way('post')], '2026-03-04'), '');
  assert.equal(receivedOn([way('post')], '2026-03-05'), '2026-03-05');
  assert.equal(receivedOn([way('post', { delivered_at: '2026-03-03T09:00:00Z' })], '2026-03-05'), '2026-03-03');
});

test('Regel: frühester Weg zählt; fehlgeschlagene und stornierte nicht', () => {
  const post = way('post', { registered: 'einschreiben', state: 'zugestellt', delivered_at: '2026-03-06T09:00:00Z' });
  assert.equal(receivedOn([post, way('email')], '2026-03-10'), '2026-03-02');
  assert.equal(receivedOn([way('email', { state: 'fehlgeschlagen' }), way('post', { state: 'storniert' })], '2026-03-10'), '');
});

test('E-Mail: sofort in Vorgang und Abrechnung, nur einmal', async () => {
  const n = shipment([way('email')]);
  await go(n);
  assert.deepEqual(writes.map(([m, r]) => `${m} ${r}`), ['PATCH /cases/V000001', `POST /statements/NK-${n.slice(3)}/delivery`]);
  assert.deepEqual(writes[0][2], { version: 3, fields: { received_on: '2026-03-02' } });
  assert.deepEqual(writes[1][2], { version: 1, sent_on: '2026-03-02', sent_via: 'email', received_on: '2026-03-02' });
  assert.equal(events(n).length, 2);
  // cleared by a person afterwards: not entered a second time
  cases.fields = {}; statement.received_on = null; writes = [];
  await go(n, NOW, true);
  assert.deepEqual(writes, []);
});

test('Brief: vorher nichts, nach drei Tagen eingetragen, nach dem Zeitfenster kein Aufruf', async () => {
  const n = shipment([way('post')]);
  await go(n);
  assert.deepEqual(writes, []);
  await go(n, new Date('2026-04-01T12:00:00Z'));
  assert.deepEqual(writes, []);
  await go(n, new Date('2026-03-05T12:00:00Z'));
  assert.equal(statement.received_on, '2026-03-05');
  assert.equal(cases.fields.received_on, '2026-03-05');
});

test('Einschreiben unterwegs, Person schaut nach: nur Versandtag und Weg', async () => {
  const n = shipment([way('post', { registered: 'einwurf' })]);
  await go(n, NOW, true);
  assert.deepEqual(writes.map(([, , b]) => b), [{ version: 1, sent_on: '2026-03-02', sent_via: 'post' }]);
});

test('Von Hand eingetragenes Datum bleibt', async () => {
  cases.fields = { received_on: '2026-03-01' };
  Object.assign(statement, { sent_on: '2026-02-28', received_on: '2026-03-01' });
  await go(shipment([way('email')]));
  assert.deepEqual(writes, []);
});

test('Kündigung, Widerspruch und ein anderes Schreiben zum Vorgang bleiben unberührt', async () => {
  for (const [type, kind] of [['termination', 'Kündigung'], ['utility_objection', 'Brief'], ['utility_statement', 'Brief']]) {
    cases = { type, version: 1, fields: {} };
    await go(shipment([way('email')], { kind, external_key: null }));
  }
  assert.deepEqual(writes, []);
});

test('Andere App nicht erreichbar: kein Fehler, Versand bleibt, nächster Lauf trägt ein', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const n = shipment([way('email')]);
  down = true;
  await go(n);
  assert.equal(log.mock.callCount(), 1, 'the statement is read first, the case waits for it');
  assert.match(log.mock.calls[0].arguments[0], /nicht erreichbar/);
  assert.equal(getDb().prepare('SELECT state FROM deliveries ORDER BY id DESC').get().state, 'gesendet');
  down = false;
  await go(n);
});
