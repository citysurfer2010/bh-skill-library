'use strict';
/** The rules of a town: entered with their source, changed with history, archived; without them nothing is proposed. */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const values = require('../lib/adjust-values');
const store = require('../lib/adjust-store');
const { me, fx } = x;

before(x.setup);
after(x.teardown);

const PLACE = 'Beispielort Nord';
const cap = (more = {}) => ({ kind: 'place_rule', rule: 'cap', place: PLACE, value: 15, valid_from: '2026-01-01', valid_to: '', source: 'Verordnung, § 1', checked_on: '2026-12-01', ...more });
const table = { kind: 'place_rule', rule: 'rent_table', place: PLACE, value: 'Mietspiegel Beispielort Nord 2026', source: 'Amtsblatt 3', checked_on: '2026-12-01', qualified: false };
const found = () => values.list().place_rules.filter((r) => r.place === PLACE);
const calc = (t) => store.calculation(t.number, { type: 'comparable' }).calc;

test('ohne Regel des Ortes gesperrt, mit Regeln gerechnet, nach dem Archivieren wieder gesperrt', () => {
  const t = x.tenancy({ city: PLACE, table: 0 });
  values.save({ kind: 'rent_table', unit: t.unit, per_sqm_cents: 1000, field: 'A1', edition: table.value, source: 'Seite 3', as_of: '2026-12-01' }, me);
  assert.deepEqual([calc(t).blockers, calc(t).codes, calc(t).new_cents], [[`Regeln für ${PLACE} fehlen`], ['rule_missing'], null]);
  values.save(cap(), me);
  assert.deepEqual(calc(t).codes, ['rule_missing'], 'der Mietspiegel fehlt noch');
  values.save(table, me);
  assert.equal(calc(t).new_cents, 80500);
  const [first] = found();
  values.save({ kind: 'place_rule', id: first.id, version: first.version, archive: true }, me);
  assert.deepEqual(calc(t).blockers, [`Regeln für ${PLACE} fehlen`]);
  assert.ok(!found().some((r) => r.id === first.id));
});

test('Pflichtangaben, keine zwei Regeln für denselben Tag, Änderung mit Verlauf und Stand', () => {
  for (const [more, message] of [[{ source: ' ' }, /Fundstelle/], [{ place: '' }, /Ort fehlt/], [{ value: 18 }, /20 oder 15/], [{ checked_on: '2027-01-01' }, /Zukunft/], [{ checked_on: '' }, /Geprüft am/],
    [{ valid_to: '2025-01-01' }, /liegt vor/], [{ rule: 'rent_brake', value: 'ja' }, /true/], [{ rule: 'other' }, /rule ist/], [{ unknown: 1 }, /Unbekannte/]]) {
    assert.throws(() => values.save(cap(more), me), message, JSON.stringify(more));
  }
  values.save(cap({ valid_to: '2026-12-31' }), me);
  assert.throws(() => values.save(cap({ valid_from: '2026-06-01', place: PLACE.toUpperCase() }), me), /schon eine solche Regel/);
  values.save(cap({ valid_from: '2027-01-01', value: 20 }), me);
  const old = found().find((r) => r.key === 'cap' && r.to === '2026-12-31');
  values.save(cap({ id: old.id, version: old.version, valid_to: '2026-12-31', source: 'Verordnung, § 2' }), me);
  assert.throws(() => values.save(cap({ id: old.id, version: old.version }), me), /inzwischen geändert/);
  assert.throws(() => values.save(cap({ id: 99999, version: 1 }), me), /nicht mehr/);
  const now = found().find((r) => r.id === old.id);
  assert.deepEqual(now.history.map((e) => [e.kind, e.field, e.old_value, e.new_value]), [['change', 'source', 'Verordnung, § 1', 'Verordnung, § 2'], ['create', '', '', 'Verordnung, § 1']]);
});

test('eintragen nur als Admin in der App, nicht über Werkzeuge', async () => {
  const body = cap({ place: 'Beispielort West' });
  assert.equal((await fx.t.call('/api/rent-values', { as: 'u@beispiel.de', role: 'user', method: 'POST', body })).status, 403);
  assert.equal((await fx.t.call('/api/external/rent-values', { method: 'POST', body, headers: { 'x-act-as-secret': x.SECRET, 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' } })).status, 404);
  const made = await fx.t.call('/api/rent-values', { as: 'a@beispiel.de', role: 'admin', method: 'POST', body });
  assert.ok(made.status < 300 && (await made.json()).place_rules.some((r) => r.place === 'Beispielort West'));
});
