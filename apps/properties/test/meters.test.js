'use strict';
/** Meters and their readings: locks, corrections, hints and the computed consumption, also across a replaced meter. Invented data only. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const r = require('../lib/records');
const db = require('../lib/db');
const { dossier, unitDossier, placeDossier } = require('../lib/dossier');
const { today, addDays } = require('../lib/dates');

const me = { email: 'erika@beispiel.de' };
const make = (object, body) => r.create(object, body, me).number;
const get = (object, number) => r.get(object, number);
const change = (object, number, body) => r.update(object, number, { ...body, version: get(object, number).version }, me);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
const archive = (object, number) => r.archive(object, number, { version: get(object, number).version }, me);
let building; let n = 0;

before(() => {
  building = make('building', { property: make('property', { name: 'WEG Musterstraße' }), street: 'Musterstraße', house_no: '3a' });
});

const unit = () => { n += 1; return make('unit', { building, unit_no: `WE ${n}`, kind: 'flat' }); };
const meter = (more = {}) => make('meter', { unit: more.building ? undefined : more.unit || unit(), kind: 'cold_water', meter_no: `Z${n += 1}`, measure_unit: 'm3', ...more });
const read = (m, read_on, value, more = {}) => make('meter_reading', { meter: m, read_on, value, occasion: 'interim', source: 'own', ...more });
const codes = (m) => get('meter', m).notices.map((x) => x.code);

test('a meter hangs on a unit or a building, its number once per place and kind, its status is computed', () => {
  const u = unit();
  const m = meter({ unit: u, meter_no: 'KW-1', room: 'Bad', contract_party: 'landlord', installed_on: '2020-01-01' });
  assert.match(m, /^Z-\d{4}$/);
  assert.deepEqual([get('meter', m).status_label, get('meter', m).labels.kind], ['Aktiv', 'Kaltwasser']);
  refuses(() => meter({ unit: u, meter_no: 'KW-1' }), /gibt es schon/);
  refuses(() => make('meter', { kind: 'gas', meter_no: 'x', measure_unit: 'm3' }), /genau eine Zuordnung/);
  assert.equal(get('meter', meter({ building })).building, building);
  change('meter', m, { removed_on: '2024-01-01' });
  assert.equal(get('meter', m).status_label, 'Ausgebaut');
  refuses(() => change('meter', m, { removed_on: '2019-01-01' }), /passen nicht zusammen/);
});

test('readings are locked: not in the future, not after removal, unit of the meter, tenancy of the unit', () => {
  const u = unit();
  const m = meter({ unit: u, removed_on: '2025-06-30' });
  const own = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: u }] } });
  const other = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: unit() }] } });
  const x = read(m, '2025-01-01', 10, { agreement: own });
  assert.equal(get('meter_reading', x).measure_unit, 'm3', 'taken from the meter');
  refuses(() => read(m, addDays(today(), 1), 11), /Zukunft/);
  refuses(() => read(m, '2025-07-01', 11), /Ausbau/);
  refuses(() => read(m, '2025-02-01', 11, { measure_unit: 'kwh' }), /wie am Zähler/);
  refuses(() => read(m, '2025-02-01', 11, { agreement: other }), /gehört nicht zur Einheit/);
  refuses(() => read(m, '2025-02-01', -1), /Bereich/);
  refuses(() => read(m, '2025-02-01', undefined), /Stand: fehlt/);
  refuses(() => change('meter', m, { removed_on: '2024-12-31' }), /Ablesung/);
  refuses(() => change('meter', m, { measure_unit: 'kwh' }), /Ablesung/);
});

test('a reading never changes; a correction needs a reason and replaces it', () => {
  const m = meter();
  const wrong = read(m, '2025-01-01', 100);
  refuses(() => change('meter_reading', wrong, { value: 1 }), /korrigiert/);
  refuses(() => archive('meter_reading', wrong), /korrigiert/);
  refuses(() => db.run('UPDATE meter_reading SET value = 1 WHERE number = ?', wrong), /IMMUTABLE/);
  refuses(() => db.run('DELETE FROM meter_reading'), /IMMUTABLE/);
  refuses(() => db.run('INSERT OR REPLACE INTO meter_reading SELECT * FROM meter_reading WHERE number = ?', wrong), /IMMUTABLE/);
  refuses(() => read(m, '2025-01-01', 90, { corrects: wrong }), /Grund/);
  refuses(() => read(m, '2025-01-01', 90, { cancel_reason: 'x' }), /Grund/);
  refuses(() => read(meter(), '2025-01-01', 90, { corrects: wrong, cancel_reason: 'x' }), /desselben Zählers/);
  const right = read(m, '2025-01-01', 90, { corrects: wrong, cancel_reason: 'Zahlendreher' });
  assert.deepEqual([get('meter_reading', wrong).corrected_by, get('meter_reading', wrong).counts, get('meter_reading', right).counts], [right, false, true]);
  refuses(() => read(m, '2025-01-01', 80, { corrects: wrong, cancel_reason: 'x' }), /gibt es schon/);
  refuses(() => archive('meter', m), /Erst Zählerstand korrigieren/);
  make('meter_reading', { meter: m, read_on: '2025-01-01', occasion: 'interim', source: 'own', corrects: right, cancel_reason: 'falscher Zähler' });
  assert.equal(get('meter', m).last_reading, null, 'a correction without a value takes it back');
  assert.equal(archive('meter', m).archived, true);
});

test('a lower or higher value than its neighbours is asked about, not refused; calibration runs out', () => {
  const m = meter();
  read(m, '2025-01-01', 100);
  read(m, '2025-06-01', 150);
  const late = read(m, '2025-03-01', 170);
  assert.deepEqual(get('meter_reading', late).notices.map((x) => x.code), ['above_next']);
  const low = read(m, '2025-07-01', 140);
  assert.deepEqual(get('meter_reading', low).notices.map((x) => x.code), ['below_previous']);
  assert.deepEqual(codes(m).sort(), ['above_next', 'below_previous']);
  assert.deepEqual(codes(meter({ calibrated_until: addDays(today(), -1) })), ['calibration_over']);
  assert.deepEqual(codes(meter({ calibrated_until: addDays(today(), 60) })), ['calibration_due']);
  assert.deepEqual(codes(meter({ calibrated_until: addDays(today(), 400) })), []);
});

test('consumption with days, across a replaced meter and per tenancy; a move without a reading is pointed out', () => {
  const u = unit();
  const old = meter({ unit: u, installed_on: '2023-01-01', removed_on: '2024-06-30' });
  const next = meter({ unit: u, predecessor: old, installed_on: '2024-06-30' });
  refuses(() => change('meter', next, { predecessor: next }), /Vorgänger/);
  refuses(() => meter({ predecessor: old }), /Vorgänger/);
  const first = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', end_on: '2024-09-30', children: { agreement_unit: [{ unit: u }] } });
  const second = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-10-01', children: { agreement_unit: [{ unit: u }] } });
  read(old, '2024-01-01', 100);
  read(old, '2024-06-30', 130, { occasion: 'removal' });
  read(next, '2024-06-30', 5, { occasion: 'install' });
  const move = read(next, '2024-09-30', 25, { occasion: 'move_out' });
  assert.deepEqual([get('meter_reading', move).consumption, get('meter_reading', move).days], [20, 92]);
  const d = dossier('meter', next);
  assert.deepEqual(d.tenancies.map((t) => [t.agreement, t.consumption, t.from, t.to]), [[second, null, '2024-10-01', null], [first, 50, '2024-01-01', '2024-09-30']],
    'old end 130 - old start 100 + new 25 - new start 5');
  assert.deepEqual(d.readings.map((x) => x.value), [25, 5]);
  assert.equal(d.predecessor.number, old);
  read(next, '2024-10-01', 25, { occasion: 'move_in' });
  read(next, '2024-12-31', 40);
  assert.equal(dossier('meter', next).tenancies[0].consumption, 15, 'a running tenancy up to the latest reading');
  assert.ok(!codes(next).includes('move_without_reading'));
  const bare = unit(); const b = meter({ unit: bare });
  read(b, '2024-01-01', 1);
  make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-05-01', children: { agreement_unit: [{ unit: bare }] } });
  assert.deepEqual(codes(b), ['move_without_reading']);
});

test('the reading closest to the move counts, on either side', () => {
  const u = unit(); const m = meter({ unit: u });
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-03-01', end_on: '2024-08-31', children: { agreement_unit: [{ unit: u }] } });
  read(m, '2024-02-25', 8); read(m, '2024-03-02', 10); read(m, '2024-08-28', 30); read(m, '2024-09-01', 33);
  assert.equal(dossier('meter', m).tenancies.find((t) => t.agreement === a).consumption, 23);
});

test('meters stand at unit, building and agreement', () => {
  const u = unit();
  const m = meter({ unit: u });
  const house = meter({ building, kind: 'power', measure_unit: 'kwh' });
  const a = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: '2024-01-01', children: { agreement_unit: [{ unit: u }] } });
  assert.deepEqual(unitDossier(u).meters.map((x) => x.number), [m]);
  assert.ok(placeDossier(building).meters.some((x) => x.number === house));
  assert.deepEqual(dossier('agreement', a).meters.map((x) => x.number), [m]);
  refuses(() => archive('unit', u), /Erst/);
});
