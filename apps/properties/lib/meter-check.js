'use strict';
/** Rules of a meter and of a new reading, said in words before the database says them. */
const { one } = require('./db');
const { today } = require('./dates');
const { fail } = require('./errors');

/** A new reading takes the measure of its meter. */
function reading(v) {
  const meter = one('SELECT * FROM meter WHERE id = ?', v.meter);
  if (!v.corrects !== !v.cancel_reason) throw fail('Eine Korrektur braucht den korrigierten Stand und einen Grund');
  if (v.corrects && one('SELECT meter FROM meter_reading WHERE id = ?', v.corrects).meter !== v.meter) throw fail('Korrigiert wird nur ein Stand desselben Zählers');
  if (v.value === null && !v.corrects) throw fail('Stand: fehlt');
  if (v.read_on > today()) throw fail('Abgelesen am: nicht in der Zukunft');
  if (v.value !== null && meter.removed_on && v.read_on > meter.removed_on) throw fail('Abgelesen am: nicht nach dem Ausbau des Zählers');
  v.measure_unit = v.measure_unit || meter.measure_unit;
  if (v.measure_unit !== meter.measure_unit) throw fail('Maßeinheit: wie am Zähler');
  if (v.agreement && !(meter.unit && one('SELECT 1 FROM agreement_unit WHERE agreement = ? AND unit = ? AND archived_at IS NULL', v.agreement, meter.unit))) {
    throw fail('Das Mietverhältnis gehört nicht zur Einheit des Zählers');
  }
}

/** The predecessor is another meter of the same place and kind, and the chain never closes. */
function problem(row) {
  if (!row.predecessor) return null;
  const same = (p) => p.kind === row.kind && p.unit === row.unit && p.building === row.building;
  for (let id = row.predecessor; id;) {
    const p = one('SELECT * FROM meter WHERE id = ?', id);
    if (p.id === row.id || !same(p)) return 'Vorgänger: nur ein anderer Zähler derselben Art am selben Ort';
    id = p.predecessor;
  }
  return null;
}

module.exports = { reading, problem };
