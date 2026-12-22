'use strict';
/** Edge rules of the address history (22.12.2026): ends set by hand, unknown starts, emptied fields, all or nothing. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'address-rules-'));
const { startApp } = require('./helpers');
const { getDb } = require('../lib/db');
const contacts = require('../lib/contacts');
const addresses = require('../lib/addresses');

const OLD = { street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt' };
const NEW = { street: 'Musterstraße 5', zip: '12345', city: 'Beispielstadt' };
const person = (extra = OLD) => contacts.create({ type: 'person', first_name: 'Erika', last_name: 'Mustermann', ...extra }, 'a@beispiel.de');
const main = (id) => contacts.get(id).addresses.filter((a) => a.kind === 'main');
const spans = (id) => main(id).map((a) => [a.valid_from, a.valid_to, a.status]);
const at = (t) => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T11:00:00Z') });

test('moving the start of the successor later does not reopen an address ended by hand', (t) => {
  at(t);
  for (const [ended, start, moved] of [['2026-12-21', '2026-12-22', '2027-01-05'], ['2026-12-31', '2026-12-15', '2027-03-01']]) {
    const p = person();
    addresses.correct(p.id, main(p.id)[0].id, { valid_from: '2020-01-01' });
    addresses.end(p.id, main(p.id)[0].id, { valid_to: ended });
    addresses.add(p.id, { ...NEW, valid_from: start });
    addresses.correct(p.id, main(p.id)[0].id, { valid_from: moved });
    assert.deepEqual(main(p.id)[1].valid_to, ended);
  }
});

test('an end set by hand on the day the successor already gave is remembered too', (t) => {
  at(t); const p = person();
  addresses.add(p.id, NEW);
  addresses.end(p.id, main(p.id)[1].id, { valid_to: '2026-12-21' });
  addresses.remove(p.id, main(p.id)[0].id);
  assert.deepEqual(spans(p.id), [[null, '2026-12-21', 'past']]);
});

test('a backdated address after one with unknown start asks what it is, also after an ended one', (t) => {
  at(t);
  for (const ended of [null, '2026-12-21']) {
    const p = person();
    if (ended) addresses.end(p.id, main(p.id)[0].id, { valid_to: ended });
    assert.throws(() => addresses.add(p.id, { ...NEW, valid_from: '2026-06-01' }), (e) => e.status === 409 && e.reason === 'unknown_start');
    assert.throws(() => addresses.add(p.id, { ...NEW, valid_from: '2026-06-01', entry: 'guess' }), /Umzug oder frühere Anschrift/);
    assert.equal(main(p.id).length, 1);
  }
  const p = person(); addresses.end(p.id, main(p.id)[0].id, { valid_to: '2026-03-31' });
  addresses.add(p.id, { ...NEW, valid_from: '2026-06-01' });
  assert.equal(main(p.id).length, 2, 'after the end there is nothing to ask');
});

test('"move": the new one is valid from the date, the former ends the day before or keeps its earlier end', (t) => {
  at(t); const p = person();
  addresses.add(p.id, { ...NEW, valid_from: '2026-06-01', entry: 'move' });
  assert.deepEqual(spans(p.id), [['2026-06-01', null, 'current'], [null, '2026-05-31', 'past']]);
  const q = person(); addresses.end(q.id, main(q.id)[0].id, { valid_to: '2026-12-10' });
  addresses.add(q.id, { ...NEW, valid_from: '2026-12-15' });
  addresses.correct(q.id, main(q.id)[0].id, { valid_from: '2026-06-01' });
  assert.deepEqual(spans(q.id), [['2026-06-01', null, 'current'], [null, '2026-05-31', 'past']]);
  addresses.remove(q.id, main(q.id)[0].id);
  assert.deepEqual(spans(q.id), [[null, '2026-12-10', 'past']]);
});

test('"former": needs a last day; the one until now starts the day after and stays current or keeps its end', (t) => {
  at(t);
  for (const ended of [null, '2026-12-21']) {
    const p = person();
    if (ended) addresses.end(p.id, main(p.id)[0].id, { valid_to: ended });
    const former = { ...NEW, valid_from: '2025-01-01', entry: 'former' };
    assert.throws(() => addresses.add(p.id, former), (e) => /Gültig bis fehlt/.test(e.message) && e.field === 'valid_to');
    assert.throws(() => addresses.add(p.id, { ...former, valid_to: '2024-12-31' }), /vor Gültig ab/);
    assert.throws(() => addresses.add(p.id, { ...former, valid_to: ended || '2026-12-22' }), /Gültig bis muss vor dem/);
    addresses.add(p.id, { ...former, valid_to: '2025-12-31' });
    assert.deepEqual(spans(p.id), [['2026-01-01', ended, ended ? 'past' : 'current'], ['2025-01-01', '2025-12-31', 'past']]);
    assert.equal(contacts.get(p.id).street, ended ? '' : 'Musterstraße 3a');
  }
});

test('correct may move a start back to wherever add would have allowed it', (t) => {
  at(t); const p = person();
  addresses.end(p.id, main(p.id)[0].id, { valid_to: '2026-06-30' });
  addresses.add(p.id, { ...NEW, valid_from: '2026-09-01' });
  addresses.correct(p.id, main(p.id)[0].id, { valid_from: '2026-05-01' });
  assert.deepEqual(spans(p.id), [['2026-05-01', null, 'current'], [null, '2026-04-30', 'past']]);
  addresses.correct(p.id, main(p.id)[0].id, { valid_from: '2026-09-01' });
  assert.equal(main(p.id)[1].valid_to, '2026-06-30');
});

test('emptying street, zip and town ends the address also with a foreign country, and only once', (t) => {
  at(t); const p = person({ ...OLD, country: 'Österreich' });
  contacts.update(p.id, { street: '', zip: '', city: '' });
  assert.deepEqual(spans(p.id), [[null, '2026-12-21', 'past']]);
  assert.equal(main(p.id)[0].street, 'Musterstraße 3a');
  contacts.update(p.id, { street: '', zip: '', city: '', country: 'Österreich' });
  assert.equal(main(p.id).length, 1);
  assert.equal(main(person({ country: 'Österreich' }).id).length, 1, 'a country alone is still taken');
});

test('ending needs a day; kinds are only the known ones', (t) => {
  at(t); const p = person();
  for (const input of [{}, { valid_to: '' }]) assert.throws(() => addresses.end(p.id, main(p.id)[0].id, input), /Letzter gültiger Tag fehlt/);
  for (const kind of ['toString', '__proto__', 'constructor']) assert.throws(() => addresses.add(p.id, { ...NEW, kind }), /Unbekannte Art/);
});

test('emptying the old fields on the day an address began removes it: there is no day to keep', (t) => {
  at(t); const p = person({});
  addresses.add(p.id, NEW);
  contacts.update(p.id, { street: '', zip: '', city: '' });
  assert.deepEqual(main(p.id), []);
});

test('create and update are all or nothing when writing the address fails', () => {
  const p = person();
  const count = () => getDb().prepare('SELECT count(*) AS n FROM contacts').get().n;
  const before = count();
  getDb().exec("CREATE TRIGGER boom_i BEFORE INSERT ON contact_addresses BEGIN SELECT RAISE(ABORT, 'boom'); END; CREATE TRIGGER boom_u BEFORE UPDATE ON contact_addresses BEGIN SELECT RAISE(ABORT, 'boom'); END");
  try {
    assert.throws(() => person(), /boom/);
    assert.equal(count(), before, 'no contact without its address');
    assert.throws(() => contacts.update(p.id, { phone: '030 000', city: 'Beispielstadt' }), /boom/);
    assert.equal(contacts.get(p.id).phone, '');
  } finally { getDb().exec('DROP TRIGGER boom_i; DROP TRIGGER boom_u'); }
});

test('"former" with a known start or after an ended one: only in a gap, never dropped silently', () => {
  const at = (from, to) => ({ ...NEW, valid_from: from, valid_to: to, entry: 'former' });
  const known = person(OLD); addresses.correct(known.id, addresses.list(known.id)[0].id, { valid_from: '2015-01-01' });
  const before = spans(known.id);
  assert.throws(() => addresses.add(known.id, at('2020-01-01', '2020-12-31')), (e) => e.status === 400 && /schon eine Anschrift/.test(e.message));
  assert.throws(() => addresses.add(known.id, at('2014-01-01', '2015-01-01')), /schon eine Anschrift/);
  assert.throws(() => addresses.add(known.id, at('2010-01-01')), /Gültig bis fehlt/);
  assert.deepEqual(spans(known.id), before, 'nothing changed');
  addresses.add(known.id, at('2010-01-01', '2014-12-31'));
  assert.deepEqual(spans(known.id).map((s) => s.slice(0, 2)), [['2015-01-01', null], ['2010-01-01', '2014-12-31']]);
  const ended = person(OLD); addresses.end(ended.id, addresses.list(ended.id)[0].id, { valid_to: '2024-11-30' });
  addresses.add(ended.id, at('2024-12-05', '2024-12-10'));
  assert.deepEqual(spans(ended.id).map((s) => s.slice(0, 2)), [['2024-12-05', '2024-12-10'], [null, '2024-11-30']]);
});

test('API: the page is asked (409 with a reason), other apps without a choice mean a move', async () => {
  const secretFile = path.join(process.env.DATA_DIR, 'act-as-choice'); fs.writeFileSync(secretFile, 's'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;
  const t = await startApp();
  const page = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: t.base } };
  const app = { headers: { 'x-act-as-secret': 's'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } };
  const post = async (base, who, body) => {
    const p = person(OLD); const r = await t.call(`${base}/contacts/${p.number}/addresses`, { ...who, method: 'POST', body: { ...NEW, valid_from: '2025-01-01', ...body } });
    return { status: r.status, body: await r.json(), spans: spans(p.id).map((s) => s.slice(0, 2)) };
  };
  try {
    const asked = await post('/api', page, {});
    assert.deepEqual([asked.status, asked.body.reason, asked.spans.length], [409, 'unknown_start', 1]);
    assert.deepEqual((await post('/api', page, { entry: 'move' })).spans, [['2025-01-01', null], [null, '2024-12-31']]);
    for (const body of [{}, { entry: '' }]) {
      const other = await post('/api/external', app, body);
      assert.deepEqual([other.status, other.spans], [201, [['2025-01-01', null], [null, '2024-12-31']]]);
    }
    assert.deepEqual((await post('/api/external', app, { entry: 'former', valid_to: '2025-06-30' })).spans, [['2025-07-01', null], ['2025-01-01', '2025-06-30']]);
  } finally { await t.close(); delete process.env.BH_ACT_AS_FILE; }
});
