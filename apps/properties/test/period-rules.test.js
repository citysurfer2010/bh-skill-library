'use strict';
/** Deadline and periods of the statements, tenancy without a unit, contracts with notice. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const utility = require('../lib/utility');
const { list } = require('../lib/lists');
const { today, addDays, addMonths } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const now = today();
let building; let unit;

before(() => {
  const property = make('property', { name: 'WEG Musterstraße' });
  building = make('building', { property, street: 'Musterstraße', house_no: '3a' });
  unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat' });
});

const rows = (year, q) => list('statements', { year, q }).items;

test('one row per period, open parts of the year stand out, deadline is twelve months after the period', () => {
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2022-01-01', children: { agreement_unit: [{ unit }], term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: '2022-01-01' }] } });
  let out = rows(2024, a);
  assert.deepEqual(out.map((x) => [x.period_from, x.period_to, x.deadline, x.open_part]), [['2024-01-01', '2024-12-31', '2025-12-31', false]]);
  const draft = utility.saveDraft(a, { period_from: '2023-03-01', period_to: '2024-02-29' }, me);
  out = rows(2024, a);
  assert.deepEqual(out.map((x) => [x.number, x.period_from, x.period_to, x.deadline, x.open_part, x.state === 'draft']), [
    [`${a}/2024`, '2023-03-01', '2024-02-29', '2025-02-28', false, true],
    [`${a}/2024/2`, '2024-03-01', '2024-12-31', '2025-12-31', true, false]]);
  assert.equal(out[0].statement, draft.statement.number);
  assert.match(out[1].notes.join(' '), /noch nicht abgerechnet/);
  utility.saveDraft(a, { period_from: '2024-03-01', period_to: '2024-12-31' }, me);
  assert.deepEqual(rows(2024, a).map((x) => x.state), ['draft', 'draft']);
});

test('a tenancy without a unit has missing documents', () => {
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01' });
  const [row] = rows(2024, a);
  assert.equal(row.state, 'missing');
  assert.match(row.reasons.join(' '), /keine Einheit/);
  assert.ok(utility.preview(a, { year: 2024 }).blockers.some((t) => /keine Einheit/.test(t)));
});

test('a contract is terminated only with a notice date; one that renews keeps running', () => {
  const contract = (body) => r.get('contract', make('contract', { building, type: 'other', title: 'Wartung', ...body }));
  const state = (body) => contract(body).status_label;
  assert.equal(state({ end_on: addDays(now, 30) }), 'Laufend');
  assert.equal(state({ end_on: addDays(now, -30), renewal_months: 12 }), 'Laufend', 'after its first end');
  assert.equal(state({ end_on: addDays(now, -30) }), 'Beendet');
  assert.equal(state({ end_on: addDays(now, 30), renewal_months: 12, terminated_on: now }), 'Gekündigt');
  assert.equal(state({ end_on: addDays(now, -1), renewal_months: 12, terminated_on: addDays(now, -90) }), 'Beendet');
  assert.equal(state({ terminated_on: now }), 'Gekündigt');
  const soon = { notice_months: 1, renewal_months: 12, start_on: addMonths(addDays(now, 81), -12) };
  assert.ok(contract(soon).next_cancel);
  const gone = contract({ ...soon, end_on: addDays(now, 80), terminated_on: now });
  assert.equal(gone.next_cancel, null);
  assert.equal(list('contracts', { view: 'cancel_soon' }).items.some((x) => x.number === gone.number), false);
});
