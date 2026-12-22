'use strict';
/** Addresses with history (22.12.2026): migration, new, future date, correct, end, remove, old fields, API. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'addresses-'));
const { startApp } = require('./helpers');
const { getDb, closeDb } = require('../lib/db');
const contacts = require('../lib/contacts');
const addresses = require('../lib/addresses');

const OLD = { street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt' };
const NEW = { street: 'Musterstraße 5', zip: '12345', city: 'Beispielstadt' };
const person = (extra = {}) => contacts.create({ type: 'person', first_name: 'Erika', last_name: 'Mustermann', ...extra }, 'a@beispiel.de');
/** An address whose start is known: only then an earlier one may be entered. */
const since2020 = () => { const p = person(OLD); addresses.correct(p.id, contacts.get(p.id).addresses[0].id, { valid_from: '2020-01-01' }); return p; };
const main = (id) => contacts.get(id).addresses.filter((a) => a.kind === 'main');
const spans = (id) => main(id).map((a) => [a.street, a.valid_from, a.valid_to, a.status]);
const columns = (id) => ({ ...getDb().prepare('SELECT street, zip, city, country FROM contacts WHERE id = ?').get(id) });
/** Noon in Berlin on 22.12.2026, so "today" is fixed. */
const YESTERDAY = { valid_to: '2026-12-21' };
const at = (t, iso = '2026-12-22T11:00:00Z') => t.mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) });

test('migration: existing addresses are taken over once, empty ones are not, a second start changes nothing', () => {
  const full = person(OLD); const empty = person(); const abroad = person();
  const db = getDb();
  db.exec('DROP TABLE contact_addresses; PRAGMA user_version = 0');
  db.prepare("UPDATE contacts SET country = 'Österreich' WHERE id = ?").run(abroad.id);
  db.prepare("UPDATE contacts SET country = 'Deutschland' WHERE id = ?").run(empty.id);
  closeDb();
  assert.deepEqual(spans(full.id), [['Musterstraße 3a', null, null, 'current']]);
  assert.equal(contacts.get(full.id).city, 'Musterstadt');
  assert.deepEqual(main(empty.id), []);
  assert.equal(contacts.get(abroad.id).country, 'Österreich');
  closeDb();
  assert.equal(getDb().prepare('SELECT count(*) AS n FROM contact_addresses').get().n, 2);
  addresses.remove(full.id, main(full.id)[0].id); closeDb();
  assert.deepEqual(main(full.id), [], 'a removed address does not come back with the next start');
});

test('new address: the former one ends the day before and stays; search finds the current town only', (t) => {
  at(t); const p = person(OLD);
  addresses.add(p.id, NEW);
  assert.deepEqual(spans(p.id), [['Musterstraße 5', '2026-12-22', null, 'current'], ['Musterstraße 3a', null, '2026-12-21', 'past']]);
  assert.equal(contacts.get(p.id).street, 'Musterstraße 5');
  assert.equal(columns(p.id).city, 'Beispielstadt');
  assert.ok(contacts.list({ q: 'Beispielstadt' }).items.some((c) => c.id === p.id));
  assert.ok(!contacts.list({ q: 'Musterstadt' }).items.some((c) => c.id === p.id));
  assert.throws(() => addresses.add(p.id, NEW), /Ab 22\.12\.2026 gibt es schon/);
  addresses.add(p.id, { ...OLD, kind: 'billing' });
  assert.equal(contacts.get(p.id).addresses.filter((a) => a.status === 'current').length, 2, 'one current per kind');
  assert.equal(contacts.get(p.id).street, 'Musterstraße 5', 'only the main address fills the old fields');
});

test('future date: the old address stays current until then, by the date in Berlin, without a job', (t) => {
  at(t); const p = person(OLD);
  addresses.add(p.id, { ...NEW, valid_from: '2027-02-01' });
  assert.deepEqual(spans(p.id).map((s) => s[3]), ['future', 'current']);
  assert.equal(contacts.get(p.id).street, 'Musterstraße 3a');
  t.mock.timers.setTime(Date.parse('2027-01-31T22:30:00Z'));
  assert.equal(contacts.get(p.id).street, 'Musterstraße 3a', '23:30 on 31.01. in Berlin');
  t.mock.timers.setTime(Date.parse('2027-01-31T23:30:00Z'));
  assert.equal(contacts.get(p.id).street, 'Musterstraße 5', '00:30 on 01.02. in Berlin, still 31.01. in UTC');
  assert.equal(contacts.list({}).items.find((c) => c.id === p.id).city, 'Beispielstadt');
});

test('an address entered for the past lands between the others without overlapping', (t) => {
  at(t); const p = since2020();
  addresses.add(p.id, { ...NEW, valid_from: '2026-06-01' });
  addresses.add(p.id, { street: 'Beispielweg 1', valid_from: '2026-03-01' });
  assert.deepEqual(spans(p.id).map((s) => s.slice(1, 3)), [['2026-06-01', null], ['2026-03-01', '2026-05-31'], ['2020-01-01', '2026-02-28']]);
});

test('correcting changes the entry without history; a moved start takes the former end along', (t) => {
  at(t); const p = since2020();
  addresses.add(p.id, { ...NEW, valid_from: '2026-06-01' });
  const [now, former] = main(p.id);
  addresses.correct(p.id, now.id, { street: 'Musterstraße 7', valid_from: '2026-07-01' });
  assert.deepEqual(spans(p.id), [['Musterstraße 7', '2026-07-01', null, 'current'], ['Musterstraße 3a', '2020-01-01', '2026-06-30', 'past']]);
  assert.equal(columns(p.id).street, 'Musterstraße 7');
  assert.throws(() => addresses.correct(p.id, former.id, { valid_to: '2026-07-01' }), /vor dem 01\.07\.2026/);
  assert.throws(() => addresses.correct(p.id, former.id, { valid_to: '' }), /vor dem 01\.07\.2026/);
  assert.throws(() => addresses.correct(p.id, now.id, { valid_from: '' }), /Gültig ab fehlt/);
  assert.throws(() => addresses.correct(p.id, now.id, { valid_to: '2026-01-01' }), /vor Gültig ab/);
  assert.throws(() => addresses.correct(p.id, now.id, { kind: 'postal' }), /Art lässt sich nicht ändern/);
  assert.throws(() => addresses.correct(p.id, now.id, { street: '', zip: '', city: '' }), /Straße, PLZ oder Ort/);
  assert.throws(() => addresses.correct(person().id, now.id, {}), (e) => e.status === 404);
});

test('removing a wrong entry opens the former one again, also in the middle of the chain', (t) => {
  at(t); const p = since2020();
  addresses.add(p.id, { ...NEW, valid_from: '2026-06-01' });
  addresses.add(p.id, { street: 'Beispielweg 1', valid_from: '2027-02-01' });
  addresses.remove(p.id, main(p.id)[1].id);
  assert.deepEqual(spans(p.id).map((s) => s.slice(1, 3)), [['2027-02-01', null], ['2020-01-01', '2027-01-31']]);
  addresses.remove(p.id, main(p.id)[0].id);
  assert.deepEqual(spans(p.id), [['Musterstraße 3a', '2020-01-01', null, 'current']]);
  assert.equal(columns(p.id).street, 'Musterstraße 3a');
});

test('ending: nothing is current afterwards, the history stays, a new address can follow', (t) => {
  at(t); const p = person(OLD);
  addresses.end(p.id, main(p.id)[0].id, YESTERDAY);
  assert.deepEqual(spans(p.id), [['Musterstraße 3a', null, '2026-12-21', 'past']]);
  assert.deepEqual([contacts.get(p.id).street, contacts.get(p.id).city, columns(p.id).street], ['', '', '']);
  addresses.add(p.id, NEW);
  assert.equal(contacts.get(p.id).street, 'Musterstraße 5');
  assert.throws(() => addresses.end(p.id, main(p.id)[0].id, YESTERDAY), /vor Gültig ab/);
  addresses.end(p.id, main(p.id)[0].id, { valid_to: '2026-12-31' });
  assert.equal(contacts.get(p.id).street, 'Musterstraße 5', 'a later last day keeps it current until then');
});

test('an end set by hand survives a wrong later entry that is removed again', (t) => {
  at(t); const p = person(OLD);
  addresses.end(p.id, main(p.id)[0].id, YESTERDAY);
  for (const valid_from of ['2026-12-22', '2026-12-01']) {
    addresses.add(p.id, { ...NEW, valid_from, entry: 'move' });
    addresses.remove(p.id, main(p.id)[0].id);
    assert.deepEqual(spans(p.id), [['Musterstraße 3a', null, '2026-12-21', 'past']], valid_from);
  }
  addresses.correct(p.id, main(p.id)[0].id, { valid_to: '' });
  addresses.add(p.id, NEW); addresses.remove(p.id, main(p.id)[0].id);
  assert.deepEqual(spans(p.id), [['Musterstraße 3a', null, null, 'current']], 'a cleared end stays cleared');
});

test('old fields through create and update: they correct the current address or start one', (t) => {
  at(t); const p = person(OLD);
  assert.equal(contacts.update(p.id, { street: 'Musterstraße 4' }).street, 'Musterstraße 4');
  assert.deepEqual(spans(p.id), [['Musterstraße 4', null, null, 'current']]);
  addresses.add(p.id, { ...NEW, valid_from: '2027-02-01' });
  assert.equal(contacts.update(p.id, { city: 'Musterdorf' }).city, 'Musterdorf');
  assert.equal(main(p.id)[0].city, 'Beispielstadt', 'the planned address is not touched');
  addresses.end(p.id, main(p.id)[1].id, YESTERDAY);
  contacts.update(p.id, { street: 'Beispielweg 1' });
  assert.deepEqual(spans(p.id).slice(0, 2).map((s) => s.slice(0, 3)), [['Musterstraße 5', '2027-02-01', null], ['Beispielweg 1', '2026-12-22', '2027-01-31']]);
  const q = person(OLD);
  contacts.update(q.id, { street: '', zip: '', city: '' });
  assert.deepEqual(spans(q.id), [['Musterstraße 3a', null, '2026-12-21', 'past']], 'emptying ends the address, it is not lost');
  assert.equal(contacts.get(q.id).street, '');
  assert.deepEqual(main(person({ country: 'Deutschland' }).id), []);
});

test('strict dates and required fields, with German messages', () => {
  const p = person();
  for (const [input, message] of [[{ valid_from: '01.02.2027' }, /JJJJ-MM-TT/], [{ valid_from: '2027-02-30' }, /gibt es nicht/], [{ valid_from: '2027-13-01' }, /gibt es nicht/], [{ kind: 'castle' }, /Unbekannte Art/]]) {
    assert.throws(() => addresses.add(p.id, { ...NEW, ...input }), message);
  }
  assert.throws(() => addresses.add(p.id, { note: 'nur Notiz' }), /Straße, PLZ oder Ort/);
  assert.deepEqual(main(p.id), []);
});

test('API: the page reads, adds, corrects, ends, removes; other apps only read and add', async () => {
  const secretFile = path.join(process.env.DATA_DIR, 'act-as'); fs.writeFileSync(secretFile, 's'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;
  const t = await startApp();
  const page = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: t.base } };
  const app = { headers: { 'x-act-as-secret': 's'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } };
  try {
    for (const [base, who] of [['/api', page], ['/api/external', app]]) {
      const url = `${base}/contacts/${person(OLD).number}/addresses`;
      const send = async (tail, method, body) => { const r = await t.call(url + tail, { ...who, method, body }); return [r.status, await r.json()]; };
      const [created, c] = await send('', 'POST', NEW);
      assert.deepEqual([created, c.street], [201, 'Musterstraße 5']);
      const [, read] = await send('', 'GET');
      assert.equal(read.items.length, 2); assert.equal(read.kinds.postal, 'Postanschrift');
      const id = read.items[0].id;
      if (base === '/api/external') {
        for (const [tail, method] of [[`/${id}`, 'PATCH'], [`/${id}`, 'DELETE'], [`/${id}/end`, 'POST']]) {
          assert.equal((await t.call(url + tail, { ...who, method, body: { valid_to: '2027-12-31' } })).status, 401, `${method} is not offered to other apps`);
        }
        assert.deepEqual((await send('', 'GET'))[1].items, read.items);
        continue;
      }
      assert.equal((await send(`/${id}`, 'PATCH', { street: 'Musterstraße 9' }))[1].street, 'Musterstraße 9');
      assert.equal((await send(`/${id}`, 'DELETE'))[1].street, 'Musterstraße 3a');
      const left = (await send('', 'GET'))[1].items[0].id;
      assert.deepEqual(await send(`/${left}/end`, 'POST', {}), [400, { error: 'Letzter gültiger Tag fehlt', field: 'valid_to' }]);
      assert.equal((await send(`/${left}/end`, 'POST', { valid_to: '2020-01-01' }))[1].street, '');
      assert.deepEqual(await send('/999999', 'DELETE'), [404, { error: 'Anschrift nicht gefunden' }]);
    }
    assert.equal((await t.call('/api/contacts/C999999/addresses', page)).status, 404);
    const foreign = { ...page, headers: { origin: 'https://boese.beispiel.de' } };
    assert.equal((await t.call('/api/contacts/C000001/addresses', { ...foreign, method: 'POST', body: NEW })).status, 403);
  } finally { await t.close(); delete process.env.BH_ACT_AS_FILE; }
});
