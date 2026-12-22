'use strict';
/** What may be settled and released at all: flat rate and all inclusive never, nothing without the statement of the owners, shares of the whole estate shown. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const utility = require('../lib/utility');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const refuses = (fn, pattern) => assert.throws(fn, pattern);
let building; let n = 0;

before(() => { building = make('building', { property: make('property', { name: 'WEG Musterstraße' }), street: 'Musterstraße', house_no: '3a' }); });

/** A tenancy of 2025 in a flat of its own. items: cost items of one complete statement (none: no statement). */
function tenancy({ arrangement = 'prepayment', heating = arrangement, items = null, advance = 10000, tax = 0, kind = 'flat' } = {}) {
  n += 1;
  const unit = make('unit', { building, unit_no: `WE ${n}`, kind });
  const term = advance ? [{ kind: 'service_advance', amount_cents: advance, valid_from: '2025-01-01' }] : [];
  const agreement = make('agreement', { utility_arrangement: arrangement, heating_arrangement: heating, start_on: '2025-01-01', children: { agreement_unit: [{ unit }], term } });
  if (tax) make('tax_notice', { unit, annual_cents: tax, valid_from: '2025-01-01' });
  if (items) make('cost_statement', { unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status: 'complete', children: { cost_item: items } });
  return { unit, agreement };
}

test('flat rate or all inclusive: 1.700 € of costs give no settlement and no result', () => {
  for (const arrangement of ['flat_rate', 'inclusive']) {
    const t = tenancy({ arrangement, advance: 0, items: [{ cost_type: 'water', amount_cents: 170000 }], tax: 20000 });
    const p = utility.preview(t.agreement, { year: 2025 });
    assert.deepEqual([p.lines, p.result_cents], [[], null], arrangement);
    assert.match(p.blockers.join(' '), /werden nicht abgerechnet/);
    refuses(() => utility.saveDraft(t.agreement, { year: 2025 }, me), /nicht abgerechnet/);
  }
});

test('a flat rate for heating leaves the heating out, the operating costs are settled', () => {
  const t = tenancy({ heating: 'flat_rate', items: [{ cost_type: 'water', amount_cents: 150000 }, { cost_type: 'heating', amount_cents: 90000 }] });
  const p = utility.preview(t.agreement, { year: 2025 });
  assert.equal(p.costs_cents, 150000);
  assert.equal(p.result_cents, 30000);
});

test('without the statement of the owners a flat or shop is not released: no credit of 1.000 €', () => {
  for (const kind of ['flat', 'commercial']) {
    const t = tenancy({ kind, tax: 20000 });
    const draft = utility.saveDraft(t.agreement, { year: 2025, paid_override_cents: 120000 }, me);
    assert.equal(draft.result_cents, -100000);
    assert.match(draft.blockers.join(' '), /Hausgeldabrechnung/);
    refuses(() => utility.release(draft.statement.number, { version: draft.statement.version }, me), /Hausgeldabrechnung/);
  }
});

test('total costs and key of the whole estate are shown in preview and stored statement; missing ones are a warning', () => {
  const t = tenancy({ items: [{ cost_type: 'water', amount_cents: 21680, total_cents: 400000, key_share: 54.2, key_total: 1000, allocation_key: 'mea' }, { cost_type: 'caretaker', amount_cents: 29400 }] });
  const shown = (p) => p.lines.find((l) => /Wasser/.test(l.label));
  const p = utility.preview(t.agreement, { year: 2025 });
  assert.deepEqual([shown(p).total_cents, shown(p).key_share, shown(p).key_total], [400000, 54.2, 1000]);
  assert.match(shown(p).way, /4\.000,00 €.*54,2 von 1\.000/);
  const warned = p.notices.filter((x) => /Gesamtkosten/.test(x.text));
  assert.deepEqual(warned.map((x) => x.severity), ['warning']);
  assert.match(warned[0].text, /Hauswart/);
  assert.ok(!/Wasser/.test(warned[0].text));
  const draft = utility.saveDraft(t.agreement, { year: 2025, paid_override_cents: 0 }, me);
  const done = utility.release(draft.statement.number, { version: draft.statement.version, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' }, me);
  assert.deepEqual([shown(done).total_cents, shown(done).key_total], [400000, 1000]);
});
