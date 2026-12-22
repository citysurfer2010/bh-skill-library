'use strict';
/** Second review (22.12.2026): amounts that fit, discard and cancel, predecessor ends, a frozen state the database keeps. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { records, utility, external, closeDb, one, me, make, flat, save, release, fails, itemOf } = require('./review-helpers');
const db = require('../lib/db');

after(() => closeDb());
const version = (object, number) => ({ version: records.get(object, number).version });
const heating = (amount_cents = 100000) => [{ cost_type: 'combined_heating', amount_cents }];

test('N1 heating part and CO2 must fit the amount, also for a credit', () => {
  const f = flat({ items: heating() });
  const add = (more) => make('cost_item', { cost_statement: f.statement, cost_type: 'combined_heating', ...more });
  fails(() => add({ amount_cents: 1000, heating_part_cents: 1001 }), 400, /Davon Heizung.*zwischen/);
  fails(() => add({ amount_cents: 1000, heating_part_cents: -1 }), 400, /Davon Heizung.*zwischen/);
  fails(() => add({ amount_cents: -1000, heating_part_cents: 500 }), 400, /Davon Heizung.*zwischen/);
  fails(() => add({ amount_cents: -1000, heating_part_cents: -1001 }), 400, /Davon Heizung.*zwischen/);
  fails(() => add({ amount_cents: 1000, co2_landlord_cents: 1001 }), 400, /CO2.*nicht größer/);
  fails(() => add({ amount_cents: -1000, co2_landlord_cents: 1 }), 400, /CO2.*nicht größer/);
  assert.ok(add({ amount_cents: -1000, heating_part_cents: -400 }).number);
  const item = itemOf(f);
  fails(() => records.update('cost_item', item.number, { heating_part_cents: 100001, version: item.version }, me), 400, /zwischen/);
});

test('N1 stored data that does not fit blocks the release; a reading above the heating costs is refused', () => {
  const f = flat({ items: heating() });
  db.run("UPDATE cost_item SET heating_part_cents = 200000 WHERE number = ?", itemOf(f).number);
  const p = save(f);
  assert.match(p.blockers.join(' '), /Davon Heizung.*zwischen/);
  fails(() => release(p), 409, /Davon Heizung/);
  const g = flat({ items: heating() });
  fails(() => save(g, { heating_method: 'reading', heating_override_cents: 100001 }), 400, /nicht größer/);
  assert.match(utility.preview(g.agreement, { year: 2025, heating_method: 'reading', heating_override_cents: 100001 }).blockers.join(' '), /nicht größer/);
  assert.ok(save(g, { heating_method: 'reading', heating_override_cents: 100000 }).statement);
});

test('N2 while a correction is a draft the valid version can still be read; discarding leaves it', () => {
  const f = flat();
  const first = release(save(f));
  const draft = save(f, { correct: true });
  const valid = utility.preview(f.agreement, { statement: first.statement.number });
  assert.equal(valid.released, true);
  assert.equal(valid.result_cents, first.result_cents);
  records.archive('utility_statement', draft.statement.number, { version: draft.statement.version }, me);
  const again = utility.preview(f.agreement, { year: 2025 });
  assert.equal(again.statement.number, first.statement.number);
  assert.ok(save(f, { correct: true }).statement, 'a new correction is possible');
});

test('N3 a storno is its own version with a reason and frees the period; the old state stays', () => {
  const f = flat();
  const first = release(save(f));
  const before = one('SELECT * FROM utility_statement WHERE number = ?', first.statement.number);
  const other = () => utility.saveDraft(f.agreement, { period_from: '2025-07-01', period_to: '2026-06-30' }, me);
  fails(other, 409, /überschneidet/);
  const cancel = (input) => utility.cancel(first.statement.number, input, me);
  fails(() => cancel({ version: first.statement.version, reason: '  ' }), 400, /Grund/);
  fails(() => cancel({ version: 99, reason: 'Falscher Zeitraum' }), 409, /geändert/);
  const done = cancel({ version: first.statement.version, reason: 'Falscher Zeitraum' });
  assert.deepEqual([done.cancelled, done.cancel_reason, done.statement.revision, done.statement.corrects], [true, 'Falscher Zeitraum', 2, first.statement.number]);
  assert.deepEqual(one('SELECT * FROM utility_statement WHERE number = ?', first.statement.number), before);
  assert.equal(utility.preview(f.agreement, { statement: first.statement.number }).result_cents, first.result_cents);
  fails(() => utility.cancel(done.statement.number, { version: done.statement.version, reason: 'x' }, me), 409, /storniert/);
  const draft = other();
  assert.ok(draft.statement);
  assert.ok(!draft.blockers.some((b) => /überschneidend/.test(b)));
  fails(() => save(f, { correct: true }), 409, /überschneidet/);
});

test('N3 no storno while a correction is open', () => {
  const f = flat();
  const first = release(save(f));
  save(f, { correct: true });
  fails(() => utility.cancel(first.statement.number, { version: first.statement.version, reason: 'x' }, me), 409, /Entwurf .* verwerfen/);
});

test('N4 archiving a limited successor gives the predecessor its own end back', () => {
  const f = flat();
  const [a] = records.list('term', { agreement: f.agreement, kind: 'service_advance' }).items;
  const end = () => records.get('term', a.number).valid_to;
  const term = (valid_from, valid_to) => make('term', { agreement: f.agreement, kind: 'service_advance', amount_cents: 1, valid_from, valid_to }).number;
  const b = term('2025-01-01', '2025-03-31');
  assert.equal(end(), '2024-12-31');
  records.archive('term', b, version('term', b), me);
  assert.equal(end(), null);
  records.restore('term', b, version('term', b), me);
  assert.equal(end(), '2024-12-31');
  const c = term('2025-07-01');
  records.archive('term', b, version('term', b), me);
  assert.equal(end(), '2025-06-30', 'never past the next one that is there');
  assert.ok(c);
});

test('C the database keeps a released statement, also against REPLACE and moved lines', () => {
  const f = flat();
  const done = release(save(f));
  const g = flat();
  const draft = save(g);
  assert.equal(db.all('PRAGMA recursive_triggers')[0].recursive_triggers, 1);
  for (const number of [done.statement.number, draft.statement.number]) {
    const id = one('SELECT id FROM utility_statement WHERE number = ?', number).id;
    assert.throws(() => db.run('INSERT OR REPLACE INTO utility_statement SELECT * FROM utility_statement WHERE id = ?', id), /FROZEN/, number);
    assert.throws(() => db.run('INSERT OR REPLACE INTO utility_line SELECT * FROM utility_line WHERE utility_statement = ? LIMIT 1', id), /FROZEN/, number);
  }
  const released = one('SELECT id FROM utility_statement WHERE number = ?', done.statement.number).id;
  assert.throws(() => db.run('UPDATE utility_line SET utility_statement = ? WHERE utility_statement <> ?', released, released), /FROZEN/);
});

test('C the history keeps a note in its full length', () => {
  const f = flat();
  records.update('agreement', f.agreement, { note: 'n'.repeat(2000), ...version('agreement', f.agreement) }, me);
  assert.equal(records.get('agreement', f.agreement).events[0].new_value.length, 2000);
});

test('C a finance flat that is connected elsewhere is a conflict; a double entry names the number', async () => {
  const f = flat(); const g = flat();
  const apps = require('../lib/apps');
  const real = apps.get;
  apps.get = async () => ({ items: [{ unit_key: 'haus|we7', label: 'Musterstraße, WE 7' }] });
  try {
    await external.takeOver({ kind: 'unit', ref: 'haus|we7', unit: f.unit }, me);
    await assert.rejects(external.takeOver({ kind: 'unit', ref: 'haus|we7', unit: g.unit }, me), (e) => e.status === 409 && e.message.includes(f.unit));
    assert.equal((await external.takeOver({ kind: 'unit', ref: 'haus|we7', unit: f.unit }, me)).duplicate, true);
  } finally { apps.get = real; }
  const u = records.get('unit', f.unit);
  fails(() => make('unit', { building: u.building, unit_no: u.unit_no, kind: u.kind }), 409, new RegExp(`gibt es schon: ${f.unit}`));
});
