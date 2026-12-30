'use strict';
/** Types as data: groups and subtypes, upgrade of an old database, parent rules, follow-ups and the deadline helpers. Invented data. */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
// a database as version 26.12.1 left it: old types, one of them changed by hand, one running case
const old = require('./old-types.json');
const seeded = new DatabaseSync(path.join(process.env.DATA_DIR, 'app.db'));
seeded.exec(old.schema);
for (const t of old.types) seeded.prepare(`INSERT INTO case_types (${Object.keys(t).join(', ')}) VALUES (${Object.keys(t).map(() => '?').join(', ')})`).run(...Object.values(t));
const damageFields = JSON.parse(old.types.find((t) => t.key === 'damage').fields);
damageFields.find((f) => f.key === 'insurer').label = 'Versicherer (selbst benannt)';
seeded.prepare("UPDATE case_types SET fields = ?, checklist = ? WHERE key = 'damage'").run(JSON.stringify([...damageFields, { key: 'own_note', label: 'Eigenes Feld', kind: 'text' }]), JSON.stringify(['Eigener Schritt']));
seeded.prepare("INSERT INTO cases (number, type, title, status, phase, assignee_kind, fields, created_by, updated_by, created_at, updated_at) VALUES ('V000001', 'damage', 'Alter Schaden', 'commissioned', 'in_progress', 'zottel', ?, 'erika@beispiel.de', 'erika@beispiel.de', '2026-12-01', '2026-12-01')")
  .run(JSON.stringify({ claim_no: 'S-1' }));
seeded.close();

const cases = require('../lib/cases');
const { update } = require('../lib/case-update');
const types = require('../lib/types');
const query = require('../lib/query');
const followups = require('../lib/followups');
const { noticeEnd } = require('../lib/notices');
const { load } = require('../lib/access');
const view = require('../lib/view');
const { closeDb } = require('../lib/db');

after(() => closeDb());
const me = { email: 'erika@beispiel.de', role: 'admin' };
const make = (extra, actor = me) => cases.create({ title: 'x', assignee_kind: 'me', checklist: false, ...extra }, actor);
const set = (c, patch) => update(c.number, { ...patch, version: view.detail(load(c.number, me), me).version }, me);
const keys = (list) => list.map((x) => x.key);

test('upgrade: missing fields and statuses arrive, own changes stay, running cases keep status and values', () => {
  const damage = types.get('damage');
  assert.equal(damage.label, 'Reparatur/Schaden');
  assert.equal(damage.group, 'Wohnung & Haus');
  assert.equal(damage.fields.find((f) => f.key === 'insurer').label, 'Versicherer (selbst benannt)');
  for (const k of ['own_note', 'company', 'location', 'estimated_cost', 'reported_by']) assert.ok(keys(damage.fields).includes(k), k);
  assert.deepEqual(keys(damage.statuses), ['open', 'quote', 'commissioned', 'in_progress', 'waiting_insurer', 'waiting', 'billing', 'done']);
  assert.equal(damage.statuses.find((s) => s.key === 'commissioned').label, 'Beauftragt');
  assert.ok(damage.checklist.includes('Eigener Schritt'));
  assert.equal(damage.subtypes[0].label, 'Heizung & Klima');
  const c = view.detail(load('V000001', me), me);
  assert.equal(c.status, 'commissioned'); assert.equal(c.fields.claim_no, 'S-1');
  assert.equal(types.get('payment').label, 'Zahlung/Auszahlung');
  assert.ok(keys(types.get('payment').statuses).includes('approval'));
  assert.deepEqual(keys(types.get('payment').fields), [], 'unused old fields are gone');
  assert.equal(types.get('termination').group, 'Mieter');
});

test('27.12.3: „Zugegangen am“ replaces the old label of the statement; one changed by hand stays', () => {
  const label = (t) => t.fields.find((f) => f.key === 'received_on').label;
  assert.equal(label(types.get('utility_statement')), 'Zugegangen am');
  // a database of version 2: only the label moves, nothing else is raised again
  const { upgrade } = require('../lib/type-upgrade');
  for (const [before, after] of [['Zugang nachgewiesen am', 'Zugegangen am'], ['Angekommen (eigener Name)', 'Angekommen (eigener Name)']]) {
    const conn = new DatabaseSync(':memory:');
    conn.exec('CREATE TABLE case_types (key TEXT PRIMARY KEY, fields TEXT, grp TEXT); PRAGMA user_version = 2');
    conn.prepare("INSERT INTO case_types VALUES ('utility_statement', ?, 'Mieter')").run(JSON.stringify([{ key: 'received_on', label: before, kind: 'date' }]));
    upgrade(conn, []);
    assert.equal(label({ fields: JSON.parse(conn.prepare('SELECT fields FROM case_types').get().fields) }), after);
    assert.equal(conn.prepare('PRAGMA user_version').get().user_version, 3);
  }
});

test('every type has a group', () => {
  for (const t of types.list()) assert.ok(['Wohnung & Haus', 'Mieter', 'Geld', 'Sonstiges'].includes(t.group), t.key);
});

test('subtypes: add, choose, filter, rename, hide; a used one cannot be removed', () => {
  const added = types.addSubtype('arrears', 'Nebenkosten nachzahlen');
  assert.equal(added.label, 'Nebenkosten nachzahlen');
  assert.equal(types.addSubtype('arrears', 'nebenkosten NACHZAHLEN').key, added.key, 'the same name is not added twice');
  const c = make({ type: 'arrears', subtype: added.key });
  assert.equal(c.subtype_label, 'Nebenkosten nachzahlen');
  assert.deepEqual(query.list({ subtype: `arrears:${added.key}` }, me).items.map((x) => x.number), [c.number]);
  assert.throws(() => make({ type: 'arrears', subtype: 'gibt_es_nicht' }), /Unterart/);
  types.changeSubtype('arrears', added.key, { label: 'Nachzahlung', hidden: true });
  assert.equal(view.detail(load(c.number, me), me).subtype_label, 'Nachzahlung');
  assert.throws(() => make({ type: 'arrears', subtype: added.key }), /ausgeblendet/);
  assert.equal(set(c, { next_step: 'bleibt möglich' }).subtype, added.key);
  assert.throws(() => types.save('arrears', { subtypes: [] }), /benutzt/);
  const other = types.addSubtype('arrears', 'Miete');
  types.changeSubtype('arrears', other.key, { position: 0 });
  assert.equal(types.get('arrears').subtypes[0].key, other.key);
  assert.equal(set(c, { type: 'other' }).subtype, '', 'a type change drops it');
});

test('notice period of a tenant: third working day, Saturday counts, holidays and Sundays not', () => {
  for (const [received, end] of [
    ['2027-01-05', '2027-03-31'], ['2027-01-06', '2027-04-30'], // New Year's day is a Friday holiday
    ['2027-04-03', '2027-06-30'], ['2027-04-06', '2027-07-31'], // Saturday is the third working day
    ['2027-07-05', '2027-09-30'], ['2027-07-06', '2027-10-31'], // then the next working day still counts
    ['2027-05-05', '2027-07-31'], ['2027-05-06', '2027-08-31'],
    ['2026-11-04', '2027-01-31'], ['2026-11-05', '2027-02-28'], ['2026-12-03', '2027-02-28'], ['2026-12-10', '2027-03-31'],
    ['2028-04-04', '2028-06-30'], // Easter does not move the first days here
    ['2026-04-04', '2026-06-30'], ['2026-04-07', '2026-06-30'], ['2026-04-08', '2026-07-31'], // Good Friday 3 April, Easter Monday 6 April
  ]) assert.equal(noticeEnd(received), end, received);
});

test('termination: suggestion only, hints for e-mail and for the landlord', () => {
  const c = make({ type: 'termination', fields: { terminated_by: 'Mieter', received_on: '2027-01-05', form: 'E-Mail' } });
  assert.equal(c.fields.lease_end, undefined, 'never filled by itself');
  assert.deepEqual(c.notices.find((n) => n.apply).apply, { field: 'lease_end', value: '2027-03-31' });
  assert.ok(c.notices.some((n) => n.text.includes('§ 568 BGB')));
  const landlord = set(c, { fields: { terminated_by: 'Vermieter', form: 'Brief unterschrieben' } });
  assert.ok(!landlord.notices.some((n) => n.apply));
  assert.ok(landlord.notices.some((n) => n.text.includes('rechtlich prüfen')));
});

const statement = () => make({ type: 'utility_statement', topic: '2025', fields: { tenant: { ref: 'C000001', label: 'Erika Mustermann' }, received_on: '2026-10-15' }, links: [{ kind: 'unit', ref: 'musterstr-3a', label: 'Musterstraße 3a' }] });

test('objection: needs a statement, takes tenant, year and flat, one open per statement', () => {
  assert.throws(() => make({ type: 'utility_objection' }), /Nebenkostenabrechnung/);
  assert.throws(() => make({ type: 'utility_objection', parent: make({ type: 'other' }).number }), /Nebenkostenabrechnung/);
  const s = statement();
  const o = make({ type: 'utility_objection', parent: s.number, fields: { received_on: '2026-11-01' } });
  assert.equal(o.topic, '2025'); assert.equal(o.fields.tenant.ref, 'C000001'); assert.equal(o.units[0].ref, 'musterstr-3a');
  assert.deepEqual(o.documents.map((d) => d.item).slice(0, 1), ['Eingang und Frist prüfen']);
  assert.equal(o.documents_label, 'Schritte'); assert.equal(o.children.length, 0);
  assert.deepEqual(o.notices.find((n) => n.apply).apply, { field: 'objection_until', value: '2027-10-15' });
  const again = make({ type: 'utility_objection', parent: s.number });
  assert.equal(again.number, o.number); assert.equal(again.duplicate, true);
  assert.ok(set(o, { fields: { received_on: '2027-11-01' } }).notices.some((n) => n.text.includes('verspätet')));
});

test('objection: lawyer raises the priority; answering and closing need a decision', () => {
  const o = make({ type: 'utility_objection', parent: statement().number, fields: { received_on: '2026-11-01' } });
  assert.equal(set(o, { fields: { represented_by: 'Mieterverein' } }).priority, 'high');
  assert.throws(() => set(o, { status: 'answered' }), /Entscheidung, Beantwortet am/);
  assert.throws(() => set(o, { status: 'done' }), /Entscheidung/);
  assert.equal(set(o, { status: 'done', fields: { decision: 'Unberechtigt' } }).phase, 'done');
});

test('closing a statement with an open objection asks; the objection stays open; it may arrive after closing', () => {
  const s = statement();
  const o = make({ type: 'utility_objection', parent: s.number, fields: { received_on: '2026-11-01' } });
  assert.throws(() => set(s, { status: 'done', close_reason: 'bezahlt' }), (e) => e.code === 'open_independent');
  const closed = set(s, { status: 'done', close_reason: 'bezahlt', keep_open_children: true });
  assert.equal(closed.phase, 'done');
  assert.equal(view.detail(load(o.number, me), me).phase, 'open');
  assert.equal(set(o, { status: 'checking' }).status, 'checking');
  set(o, { status: 'done', fields: { decision: 'Vergleich' } });
  const late = make({ type: 'utility_objection', parent: s.number, fields: { received_on: '2026-12-01' } });
  assert.equal(late.phase, 'open');
});

test('follow-up: flat, tenant and reference come along, a second click opens the same one', () => {
  const t = make({ type: 'termination', fields: { tenant: { ref: 'C000001', label: 'Erika Mustermann' } }, links: [{ kind: 'unit', ref: 'musterstr-3a', label: 'Musterstraße 3a' }] });
  assert.deepEqual(t.followups.map((f) => f.type), ['handover', 'rental', 'deposit']);
  const h = followups.create(t.number, { type: 'handover' }, me);
  assert.equal(h.fields.tenant.ref, 'C000001'); assert.equal(h.units[0].ref, 'musterstr-3a');
  assert.ok(h.links.some((l) => l.kind === 'case' && l.ref === t.number));
  assert.equal(followups.create(t.number, { type: 'handover' }, me).duplicate, true);
  assert.throws(() => followups.create(t.number, { type: 'tax' }, me), /Folgevorgang/);
});
