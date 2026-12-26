'use strict';
/** Regressions of the independent review, points 7 to 12 and the further findings: rules, rent table, modernisation, deadlines, index. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { fx, me, db, setup, teardown, tenancy, setDay } = require('./adjust-fixtures');
const rules = require('../lib/adjust-rules');
const { RULES } = require('./adjust-places');
const values = require('../lib/adjust-values');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const answer = require('../lib/adjust-answer');
const sender = require('../lib/adjust-send');
const view = require('../lib/adjust-view');
const { tick } = require('../lib/adjust-run');
const { due } = require('../lib/adjust-due');
const cal = require('../lib/adjust-calendar');

before(setup);
after(async () => { setDay(); await teardown(); });

const at = (number) => store.rowOf(number);
const v = (number) => ({ version: at(number).version });
async function release(number) {
  const seen = await sender.preview(number, me);
  assert.deepEqual(seen.problems, []);
  await sender.send(number, { ...v(number), fingerprint: seen.fingerprint }, me);
  return seen.content;
}
const comparable = (t) => store.calculation(t.number, { type: 'comparable' }).calc;
const works = (more = {}) => ({ type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000, ...more });

test('P7: der Wert muss aus der gültigen Ausgabe stammen; „qualifiziert“ kommt aus der Regel', async () => {
  const t = tenancy({ city: 'Beispielort', table: 0 });
  const unit = t.unit;
  values.save({ kind: 'rent_table', unit, per_sqm_cents: 1000, field: 'B2', edition: 'Mietspiegel Beispielort 2019', source: 'Seite 12', as_of: '2019-05-13' }, me);
  assert.match(comparable(t).blockers.join(' '), /Mietspiegel Beispielort 2019.*gültig ist/);
  values.save({ kind: 'rent_table', unit, per_sqm_cents: 1000, field: 'B2', edition: 'Mietspiegel Beispielort 2026', source: 'Seite 12', as_of: '2026-06-01' }, me);
  const letter = await release(store.propose(t.number, { type: 'comparable' }, me).number);
  assert.match(letter.body, /Mietspiegel Beispielort 2026 \(qualifizierter Mietspiegel/);
});

test('P8: Laufzeiten der Mietspiegel', () => {
  const valid = (place, day) => !!rules.ruleFor('rent_table', place, day, RULES);
  for (const [place, from, to] of [['Beispielort Süd', '2025-07-01', '2027-06-30'], ['Musterstadt', '2026-01-31', '2028-01-30'], ['Beispielort', '2026-05-28', '2028-05-27']]) {
    const step = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
    assert.deepEqual([valid(place, step(from, -1)), valid(place, from), valid(place, to), valid(place, step(to, 1))], [false, true, true, false], place);
  }
});

test('P9: Modernisierung bei Indexmiete nur mit Ausnahmegrund, der im Brief steht', async () => {
  const t = tenancy({ rent_adjustment: 'index', table: 0 });
  assert.match(store.calculation(t.number, works()).calc.blockers.join(' '), /§ 557b Abs\. 2/);
  assert.throws(() => store.propose(t.number, works({ index_exception: 'x' }), { ...me, via: 'api' }), /nur eine Person/);
  const { number } = store.propose(t.number, works({ index_exception: 'gesetzliche Pflicht zur Dämmung' }), me);
  assert.match((await release(number)).body, /trotz|Trotz[^\n]*gesetzliche Pflicht zur Dämmung/);
});

test('P10: ohne ordnungsgemäße Ankündigung oder über 10 % darüber wirkt es sechs Monate später', async () => {
  const t = tenancy({ table: 0 });
  assert.match(store.calculation(t.number, { type: 'modernization', cost_cents: 1200000 }).calc.blockers.join(' '), /ordnungsgemäß angekündigt/);
  assert.equal(store.calculation(t.number, works()).calc.effective_on, '2027-03-01');
  assert.equal(store.calculation(t.number, works({ announced_cents: 7000 })).calc.effective_on, '2027-09-01');
  const { number } = store.propose(t.number, works({ announced_properly: false }), me);
  assert.match((await release(number)).body, /Beginn des neunten Monats/);
  progress.receipt(number, v(number), me);
  assert.equal(at(number).effective_on, '2027-09-01');
  assert.equal(t.terms().at(-1).valid_from, '2027-09-01');
});

test('P11: nach Teilzustimmung läuft die Klagefrist für den Rest, bis eine Person ihn erledigt meldet', async () => {
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  progress.receipt(number, v(number), me);
  progress.consent(number, { ...v(number), outcome: 'partial', consented_cents: 75000 }, me);
  const sue = () => due('2027-05-10').some((d) => d.key === `sue:${number}`);
  assert.ok(sue());
  setDay('2027-05-10');
  await tick(null);
  assert.equal(at(number).status, 'effective');
  assert.ok(sue(), 'auch nach „Wirksam“');
  assert.equal(view.detail(number).rest_open_cents, 9000);
  progress.restSettled(number, v(number), me);
  assert.ok(!sue());
  setDay();
});

test('P12: Index schon innerhalb des Jahres erklären, Wirkung erst nach dessen Ablauf', async () => {
  const t = tenancy({ start: '2026-03-01', rent_adjustment: 'index', table: 0 });
  values.save({ kind: 'vpi', month: '2026-02', value_milli: 100000, base_year: 2020, source: 'Destatis', as_of: '2026-12-01' }, me);
  values.save({ kind: 'vpi', month: '2026-11', value_milli: 103000, base_year: 2020, source: 'Destatis', as_of: '2026-12-01' }, me);
  values.saveSetting(t.number, { index_base_month: '2026-02' }, me);
  assert.equal(store.calculation(t.number, { type: 'index' }).calc.send_from, '2027-01-01');
  setDay('2027-01-04');
  const { number } = store.propose(t.number, { type: 'index' }, me);
  assert.equal(at(number).effective_on, '2027-03-01');
  assert.match((await release(number)).body, /frühestens jedoch ab dem 01\.03\.2027/);
  progress.receipt(number, v(number), me);
  assert.equal(at(number).effective_on, '2027-03-01');
  assert.ok(rules.ruleFor('index_declaration', '*', '2027-01-04').source.includes('Fleindl'));
  setDay();
});

test('§ 193: Zustimmungsfrist am nächsten Werktag, Klagefrist unverändert; kein Hinweis auf Teilzustimmung', async () => {
  assert.equal(cal.consentEnd('2026-12-26'), '2027-03-01');
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  const letter = await release(number);
  assert.match(letter.body, /bis zum 01\.03\.2027/);
  assert.doesNotMatch(letter.body, /nur einem Teil/);
  progress.receipt(number, v(number), me);
  assert.deepEqual([at(number).consent_until, at(number).sue_until], ['2027-03-01', '2027-05-31']);
});

test('abgelehnt bleibt sichtbar; nach der Klagefrist steht dort, was zu tun ist', async () => {
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  progress.receipt(number, v(number), me);
  progress.consent(number, { ...v(number), outcome: 'rejected' }, me);
  assert.ok(view.list({ view: 'todo', q: t.number }).items.some((r) => r.number === number));
  assert.ok(!view.list({ view: 'waiting', q: t.number }).items.some((r) => r.number === number), 'Abgelehntes wartet auf nichts');
  setDay('2027-09-01');
  assert.match(view.list({ view: 'blocked', q: t.number }).items.find((r) => r.number === number).blockers.join(' '), /bitte verwerfen/);
  setDay();
});

test('ausgelaufene Staffel, Inklusivmiete, künftige Mitmieter', async () => {
  const done = tenancy({ rent_adjustment: 'stepped', terms: [{ kind: 'cold_rent', amount_cents: 60000, valid_from: '2020-01-01', valid_to: '2022-12-31', reason: 'initial' }, { kind: 'cold_rent', amount_cents: 70000, valid_from: '2023-01-01', reason: 'step' }] });
  assert.ok(view.development(done.number).next.some((r) => r.type === 'comparable' && r.possible));
  assert.match(comparable(tenancy({ utility_arrangement: 'inclusive' })).blockers.join(' '), /Inklusivmiete/);
  const t = tenancy();
  db.run("INSERT INTO agreement_party (number, agreement, role, contact_ref, contact_label, valid_from, created_by, created_at, updated_by, updated_at) VALUES ('AP-9999', ?, 'tenant_co', 'C999999', 'Max Später', '2027-06-01', 'x', 'x', 'x', 'x')", t.row().id);
  const seen = await sender.preview(store.propose(t.number, { type: 'comparable' }, me).number, me);
  assert.deepEqual(seen.content.recipients.map((r) => r.name), ['Erika Mustermann']);
});

test('von Hand verworfen kommt nicht wieder; Verwerfen bei „Geprüft“ nur mit zurückgezogener Sendung; Wiedervorlage Reform', async () => {
  const t = tenancy();
  const first = store.propose(t.number, { type: 'comparable' }, me);
  progress.discard(first.number, { ...v(first.number), reason: 'nein' }, me);
  await tick(null);
  assert.equal(db.all('SELECT * FROM adjust WHERE agreement = ?', t.row().id).length, 1);
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  fx.refuse = true;
  await assert.rejects(answer.discard(number, { ...v(number), reason: 'doch nicht' }, me), /nicht zurückziehen/);
  assert.equal(at(number).status, 'checked');
  fx.refuse = false;
  await answer.discard(number, { ...v(number), reason: 'doch nicht' }, me);
  assert.equal(at(number).status, 'discarded');
  assert.ok(!due('2027-01-28').some((d) => d.key.startsWith('reform:')));
  assert.ok(due('2027-01-29').some((d) => d.key.startsWith('reform:')));
});
