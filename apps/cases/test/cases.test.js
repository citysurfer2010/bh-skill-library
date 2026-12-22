'use strict';
// Core rules with invented data: required input, tree, history, links, deleting, filters, and the input formats of the page.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const { update } = require('../lib/case-update');
const query = require('../lib/query');
const links = require('../lib/links');
const { load } = require('../lib/access');
const { getDb, closeDb } = require('../lib/db');

after(() => closeDb());
const me = { email: 'erika@beispiel.de', role: 'admin' };
const max = { email: 'max@beispiel.de', role: 'admin' };
const make = (title, extra = {}, actor = me) => cases.create({ title, type: 'other', assignee_kind: 'me', ...extra }, actor);
const set = (c, patch, actor = me) => update(c.number, { ...patch, version: c.version }, actor);

test('three inputs are enough; number, status and history', () => {
  const c = make('Schlüssel nachmachen');
  assert.match(c.number, /^V\d{6}$/);
  assert.equal(c.status, 'open');
  assert.equal(c.mine, true);
  assert.equal(c.events[0].kind, 'created');
  assert.throws(() => cases.create({ type: 'other', assignee_kind: 'me' }, me), /Titel/);
  assert.throws(() => cases.create({ title: 'x', assignee_kind: 'me' }, me), /Vorgangsart/);
  assert.throws(() => cases.create({ title: 'x', type: 'other' }, me), /Wer ist dran/);
  assert.throws(() => make('x', { due_on: '2026-02-30' }), /JJJJ-MM-TT/);
});

test('history cannot be changed, a stale version is refused', () => {
  const c = make('Verlauf');
  const next = set(c, { next_step: 'Anrufen', priority: 'high' });
  assert.deepEqual(next.events.filter((e) => e.kind === 'change').map((e) => e.field), ['priority', 'next_step']);
  assert.throws(() => set(c, { title: 'alt' }), /inzwischen geändert/);
  assert.throws(() => getDb().prepare("UPDATE case_events SET text = 'x'").run(), /unveränderlich/);
});

test('at most three levels, no circles, closing asks for the open ones, cancel needs a reason', () => {
  let a = make('Haupt');
  const b = cases.create({ parent: a.number, title: 'Unter', due_on: '2030-01-02' }, me);
  const c = cases.create({ parent: b.number, title: 'Unterunter' }, me);
  assert.throws(() => cases.create({ parent: c.number, title: 'zu tief' }, me), /Höchstens 3/);
  a = cases.comment(a.number, { text: 'los' }, me);
  assert.equal(a.next_due, '2030-01-02');
  assert.throws(() => set(a, { parent: c.number }), /eigener Untervorgang/);
  assert.throws(() => set(a, { status: 'cancelled', close_children: true }), /Grund/);
  assert.throws(() => set(a, { status: 'done' }), /2 Untervorgänge/);
  a = set(a, { status: 'done', close_children: true });
  assert.equal(load(c.number, me).phase, 'done');
  assert.throws(() => cases.create({ parent: a.number, title: 'zu spät' }, me), /abgeschlossen/);
});

test('private: only the creator, sub cases inherit, others cannot switch it', () => {
  const p = make('Geheim', { private: true });
  assert.equal(cases.create({ parent: p.number, title: 'Teil' }, me).private, true);
  assert.throws(() => load(p.number, max), /nicht gefunden/);
  const open = make('Offen');
  assert.throws(() => set(open, { private: true }, max), /nur, wer/);
});

test('links: exact ids only, web addresses only http(s), cases show on both sides', () => {
  const a = make('A'); const b = make('B');
  const at = () => load(a.number, me);
  assert.throws(() => links.add(at(), { kind: 'document', ref: 'Hausgeld' }, me), /Format/);
  assert.throws(() => links.add(at(), { kind: 'url', url: 'javascript:alert(1)' }, me), /http/);
  assert.throws(() => links.add(at(), { kind: 'case', ref: a.number }, me), /sich selbst/);
  links.add(at(), { kind: 'unit', ref: 'Musterstraße 3a|EG', label: 'Musterstraße 3a, EG' }, me);
  links.add(at(), { kind: 'case', ref: b.number }, me);
  assert.equal(links.list(load(b.number, me), me)[0].ref, a.number);
  assert.deepEqual(query.units(me), [{ ref: 'Musterstraße 3a|EG', label: 'Musterstraße 3a, EG' }]);
  assert.equal(query.list({ unit: 'Musterstraße 3a|EG' }, me).items[0].number, a.number);
  links.remove(load(b.number, me), { kind: 'case', ref: a.number }, me);
  assert.equal(links.list(at(), me).length, 1);
  assert.throws(() => links.remove(at(), { kind: 'url', ref: 'x' }, me), /nicht gefunden/);
});

test('delete only own, empty cases without traces of others', () => {
  const empty = make('Leer');
  assert.equal(empty.can_delete, true);
  assert.deepEqual(cases.remove(empty.number, me), { deleted: empty.number });
  const talked = cases.comment(make('Mit Kommentar').number, { text: 'x' }, me);
  assert.throws(() => cases.remove(talked.number, me), /abbrechen/);
  assert.throws(() => cases.remove(make('fremd').number, max), /abbrechen/);
});

test('filters: who, due, main cases only, search words', () => {
  make('Überfällige Steuer', { type: 'tax', due_on: '2001-01-01', assignee_kind: 'zottel' });
  assert.equal(query.list({ who: 'zottel', due: 'overdue' }, me).items[0].due_class, 'overdue');
  assert.equal(query.list({ due: 'week' }, me).total, 0);
  assert.ok(query.list({ top: '1', limit: '500' }, me).items.every((c) => !c.parent));
  assert.equal(query.list({ q: 'fällige steuer', type: 'tax' }, me).total, 1);
  assert.equal(query.list({ phase: 'cancelled' }, me).total, 0);
});

test('page input: date as TT.MM.JJJJ, amounts in German notation', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'components', 'case-common.js'), 'utf8'), { window });
  const { parseDate, date, parseAmount, amount } = window.CaseUI;
  assert.equal(parseDate('1.2.2026'), '2026-02-01');
  assert.equal(parseDate('31.02.2026'), null);
  assert.equal(date('2026-12-31'), '31.12.2026');
  assert.equal(parseAmount('1.234,5'), 123450);
  assert.equal(parseAmount('-12,30 €'), -1230);
  assert.equal(parseAmount('12.5'), null);
  assert.equal(amount(123450), '1.234,50');
});
