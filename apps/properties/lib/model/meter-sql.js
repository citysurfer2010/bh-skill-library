'use strict';
/** Locks of the meters and their readings. */
const { appendOnly, trigger } = require('./append-only');
const { meter_reading: READING } = require('./objects-meter');

const inserted = (name, condition, message) => trigger(name, 'AFTER INSERT', 'meter_reading', condition, message);
const METER = '(SELECT * FROM meter WHERE id = NEW.meter)';
const readings = (more) => `EXISTS (SELECT 1 FROM meter_reading z WHERE z.meter = NEW.id AND ${more})`;

const METER_SQL = [
  appendOnly('meter_reading', READING),
  // two hours ahead of UTC is never behind the day in Berlin; the app checks the exact day
  inserted('reading_future', "NEW.read_on > date('now', '+2 hours')", 'READING_FUTURE'),
  inserted('reading_after_removal', `NEW.value IS NOT NULL AND NEW.read_on > (SELECT removed_on FROM ${METER})`, 'READING_REMOVED'),
  inserted('reading_measure', `NEW.measure_unit IS NOT (SELECT measure_unit FROM ${METER})`, 'READING_MEASURE'),
  inserted('reading_tenancy', `NEW.agreement IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agreement_unit au JOIN meter m ON m.unit = au.unit
    WHERE m.id = NEW.meter AND au.agreement = NEW.agreement AND au.archived_at IS NULL)`, 'READING_TENANCY'),
  inserted('reading_correction', `(NEW.corrects IS NULL) <> (NEW.cancel_reason IS NULL) OR (NEW.corrects IS NOT NULL AND NEW.meter <> (SELECT meter FROM meter_reading WHERE id = NEW.corrects))`, 'READING_CORRECTION'),
  inserted('reading_on_archived', 'EXISTS (SELECT 1 FROM meter WHERE id = NEW.meter AND archived_at IS NOT NULL)', 'ARCHIVED'),
  trigger('meter_keeps_readings', 'AFTER UPDATE', 'meter', `(NEW.kind <> OLD.kind OR NEW.measure_unit <> OLD.measure_unit OR NEW.unit IS NOT OLD.unit OR NEW.building IS NOT OLD.building) AND ${readings('1')}
    OR (NEW.removed_on IS NOT NULL AND ${readings('z.value IS NOT NULL AND z.read_on > NEW.removed_on AND NOT EXISTS (SELECT 1 FROM meter_reading c WHERE c.corrects = z.id)')})`, 'METER_READINGS'),
  ...['INSERT', 'UPDATE'].map((op) => trigger(`meter_predecessor_${op.toLowerCase()}`, `AFTER ${op}`, 'meter', `NEW.predecessor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM meter p WHERE p.id = NEW.predecessor
    AND p.id <> NEW.id AND p.kind = NEW.kind AND p.unit IS NEW.unit AND p.building IS NEW.building)`, 'METER_PREDECESSOR')),
].join('\n');

module.exports = { METER_SQL };
