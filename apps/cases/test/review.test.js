'use strict';
// Rules found by the review of 26.12.1: private trees, reopening, closing early, approval, type change, inheritance.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const { update } = require('../lib/case-update');
const links = require('../lib/links');
const people = require('../lib/people');
const types = require('../lib/types');
const view = require('../lib/view');
const { load } = require('../lib/access');
const { closeDb, getDb } = require('../lib/db');

after(() => closeDb());
const me = { email: 'erika@beispiel.de', role: 'admin' };
const max = { email: 'max@beispiel.de', role: 'admin' };
for (const u of [me, max]) people.remember({ ...u, name: u.email.split('@')[0] });
const make = (title, extra = {}, actor = me) => cases.create({ title, type: 'other', assignee_kind: 'me', ...extra }, actor);
const get = (c, actor = me) => view.detail(load(c.number, actor), actor);
const set = (c, patch, actor = me) => update(c.number, { ...patch, version: get(c, actor).version }, actor);
const history = (c) => JSON.stringify(get(c).events);

test('a private sub case leaves neither title nor number in the history of a public case', () => {
  const open = make('Offen');
  const secret = cases.create({ parent: open.number, title: 'Geheimer Titel', private: true }, me);
  const other = make('Auch geheim', { private: true });
  links.add(load(other.number, me), { kind: 'case', ref: open.number }, me);
  for (const hidden of ['Geheimer Titel', secret.number, other.number]) assert.ok(!history(open).includes(hidden), hidden);
});

test('under a private case everything stays private', () => {
  const p = make('Privat', { private: true });
  const child = cases.create({ parent: p.number, title: 'Teil' }, me);
  assert.throws(() => set(child, { private: false }), /bleibt alles privat/);
  const moved = set(make('Umgehängt'), { parent: p.number });
  assert.equal(moved.private, true);
  assert.throws(() => set(make('Fremd', {}, max), { parent: p.number }), /anderer Personen/);
});

test('switching to private: refused over cases of others, logged on own sub cases', () => {
  const a = make('Mit fremdem Kind');
  cases.create({ parent: a.number, title: 'Von Max' }, max);
  assert.throws(() => set(a, { private: true }), /anderer Personen/);
  const b = make('Mit eigenem Kind');
  const own = cases.create({ parent: b.number, title: 'Eigenes' }, me);
  set(b, { private: true });
  assert.equal(get(own).private, true);
  assert.ok(get(own).events.some((e) => e.field === 'private'));
});

test('reopening brings back the status from before closing', () => {
  let c = cases.create({ title: 'Schaden', type: 'damage', assignee_kind: 'me', checklist: false }, me);
  c = set(c, { status: 'commissioned' });
  c = set(c, { status: 'done' });
  assert.equal(set(c, { reopen: true }).status, 'commissioned');
  c = set(c, { status: 'cancelled', close_reason: 'doppelt' });
  assert.equal(set(c, { phase: 'in_progress' }).status, 'commissioned');
});

const statement = (title, extra) => cases.create({ title, type: 'utility_statement', topic: '2025', assignee_kind: 'me', ...extra }, me);
const sent = (c) => {
  set(c, { status: 'approval' }); set(c, { status: 'approved' });
  return set(c, { status: 'sent', fields: { send_method: 'Post', sent_on: '2026-03-01' } });
};

test('"Abgeschlossen" before sending needs a reason, also when closed along with the main case', () => {
  const c = statement('Früh');
  assert.throws(() => set(c, { status: 'done' }), (e) => e.code === 'confirm_reason');
  assert.equal(set(c, { status: 'done', close_reason: 'Mieter verzichtet' }).close_reason, 'Mieter verzichtet');
  const late = sent(statement('Normal'));
  assert.equal(set(late, { status: 'done' }).phase, 'done');
  assert.equal(set(late, { reopen: true }).status, 'sent', 'back to "sent" although it normally follows "approved"');
  const year = cases.create({ type: 'utility_statement_year', topic: '2025', assignee_kind: 'me' }, me);
  cases.create({ parent: year.number, title: 'Offen' }, me);
  assert.throws(() => set(year, { status: 'done', close_children: true }), (e) => e.code === 'confirm_reason');
  assert.equal(set(year, { status: 'done', close_children: true, close_reason: 'Jahr entfällt' }).phase, 'done');
});

test('"approved" only after "approval", never as the first status', () => {
  const c = statement('Freigabe');
  assert.throws(() => set(c, { status: 'approved' }), /nur nach „Zur Freigabe“/);
  assert.throws(() => statement('Direkt', { status: 'approved' }), /nicht beginnen/);
});

test('"Zahlung offen" keeps method and date of sending', () => {
  let c = sent(statement('Zahlung'));
  c = set(c, { status: 'payment_open' });
  assert.throws(() => set(c, { fields: { sent_on: '' } }), /Versendet am/);
});

test('type change: the old automatic date goes, unfitting field values are removed and logged', () => {
  let c = statement('Wechsel');
  c = set(c, { fields: { tenant: 'C000001', heating_cost: 100 } });
  assert.equal(c.due_on, '2026-12-31');
  c = set(c, { type: 'other' });
  assert.equal(c.due_on, null);
  assert.equal(c.remind_on, null);
  assert.deepEqual(c.fields, {});
  assert.ok(c.events.some((e) => e.field === 'Heizkosten' && !e.new_value));
  let r = cases.create({ title: 'Text', type: 'rental', assignee_kind: 'me', checklist: false, fields: { tenant: 'Erika Mustermann' } }, me);
  r = set(r, { type: 'utility_statement' });
  assert.deepEqual(r.fields, {}, 'a plain name is no contact');
});

test('a sub case takes over the person of the main case, not the one who adds it', () => {
  const p = make('Bei Erika');
  const child = cases.create({ parent: p.number, title: 'Von Max angelegt' }, max);
  assert.equal(child.assignee_ref, me.email);
  assert.equal(child.mine, false);
});

test('messages: one open sub case in the singular, all field kinds named', () => {
  const p = make('Einer');
  cases.create({ parent: p.number, title: 'Kind' }, me);
  assert.throws(() => set(p, { status: 'done' }), /^Error: 1 Untervorgang ist noch offen/);
  assert.throws(() => types.save('other', { fields: [{ key: 'x', label: 'X', kind: 'foto' }] }), /money, contact, choice oder sum/);
});

test('a case made private later vanishes from the history others read, with title and number', () => {
  const open = make('Haupt');
  const child = cases.create({ parent: open.number, title: 'Erst offen' }, me);
  const other = make('Auch erst offen');
  links.add(load(other.number, me), { kind: 'case', ref: open.number }, me);
  const moved = make('Zieht um');
  set(moved, { parent: open.number });
  set(moved, { parent: '' });
  assert.ok(JSON.stringify(get(open, max).events).includes('Erst offen'));
  for (const c of [child, other, moved]) set(c, { private: true });
  const seen = JSON.stringify(get(open, max).events);
  for (const hidden of ['Erst offen', child.number, other.number, moved.number]) assert.ok(!seen.includes(hidden), hidden);
  assert.ok(history(open).includes('Erst offen'), 'the creator still reads it');
  assert.equal(cases.create({ parent: child.number, title: 'Darunter', private: false }, me).private, true);
});

test('by phase only where the phase has one status, unless the case already is in that phase', () => {
  let c = cases.create({ title: 'Phasen', type: 'damage', assignee_kind: 'me', checklist: false }, me);
  assert.throws(() => set(c, { phase: 'waiting' }), /mehrere Status.*Wartet auf Versicherung \(\w+\).*status/);
  c = set(c, { status: types.get('damage').statuses.filter((s) => s.phase === 'waiting').at(-1).key });
  assert.equal(set(c, { phase: 'waiting', next_step: 'x' }).status, c.status);
});

test('deleting a private case keeps its title and number hidden, the history itself stays', () => {
  const open = make('Haupt mit Geist');
  const child = cases.create({ parent: open.number, title: 'Geistertitel' }, me);
  set(child, { private: true });
  const rows = () => getDb().prepare('SELECT count(*) AS n FROM case_events WHERE case_id = ?').get(load(open.number, me).id).n;
  const before = rows();
  cases.remove(child.number, me);
  assert.equal(rows(), before);
  const seen = get(open, max).events;
  for (const hidden of ['Geistertitel', child.number]) assert.ok(!JSON.stringify(seen).includes(hidden), hidden);
  assert.ok(seen.some((e) => e.kind === 'hidden'));
  assert.ok(history(open).includes('Geistertitel'), 'the creator still reads it');
});

test('"ohne Grund nur nach" takes only statuses the type has; the font is Inter first', () => {
  const statuses = types.get('other').statuses.map((s) => ({ ...s, ...(s.phase === 'done' ? { confirm_unless: ['gibtsnicht'] } : {}) }));
  assert.throws(() => types.save('other', { statuses }), /gibtsnicht/);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/css/tokens.css'), 'utf8'), /--bh-font: Inter,/);
});
