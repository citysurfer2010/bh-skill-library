'use strict';
/** Meters of a unit or building and their readings. A reading is never changed: a correction replaces it and says why. */
const { f, target } = require('./fields');
const { date } = require('../format');

const KINDS = { cold_water: 'Kaltwasser', hot_water: 'Warmwasser', heat: 'Wärmemenge', heat_cost: 'Heizkostenverteiler', power: 'Strom', gas: 'Gas', other: 'Sonstiger' };
const MEASURES = { m3: 'm³', liter: 'Liter', kwh: 'kWh', mwh: 'MWh', units: 'Einheiten' };
const number = (v) => (v === null || v === undefined ? '' : v.toLocaleString('de-DE', { maximumFractionDigits: 3 }));

module.exports = {
  meter: { prefix: 'Z', label: 'Zähler', title: (r) => `${KINDS[r.kind]} ${r.meter_no}`, exactlyOne: ['building', 'unit'],
    unique: [['unit', 'kind', 'meter_no'], ['building', 'kind', 'meter_no'], ['predecessor']], fields: {
      ...target(['building', 'unit']), kind: f.enum('Art', { values: KINDS, required: true }), meter_no: f.text('Zählernummer', { required: true }), measure_unit: f.enum('Maßeinheit', { values: MEASURES, required: true }),
      room: f.text('Raum'), location_note: f.text('Einbauort'), contract_party: f.enum('Liefervertrag läuft auf', { values: { tenant: 'Mieter', landlord: 'Vermieter', weg: 'WEG' } }),
      installed_on: f.date('Eingebaut am'), calibrated_until: f.date('Geeicht bis'),
      removed_on: f.date('Ausgebaut am', { check: '"removed_on" IS NULL OR "installed_on" IS NULL OR "removed_on" >= "installed_on"' }),
      predecessor: f.ref('Ersetzt Zähler', { ref: 'meter' }), document_ref: f.doc('Beleg (DMS)'), note: f.text('Notiz'),
    } },
  meter_reading: { prefix: 'ZS', label: 'Zählerstand', title: (r) => `${number(r.value) || 'Storno'} am ${date(r.read_on)}`, immutable: true, counter: 'corrects', unique: [['corrects']], fields: {
    meter: f.ref('Zähler', { ref: 'meter', required: true }), read_on: f.date('Abgelesen am', { required: true }), value: f.real('Stand', { min: 0 }),
    measure_unit: f.enum('Maßeinheit', { values: MEASURES }),
    occasion: f.enum('Anlass', { values: { move_in: 'Einzug', move_out: 'Auszug', year_end: 'Stichtag', interim: 'Zwischenablesung', install: 'Einbau', removal: 'Ausbau', other: 'Sonstiges' }, required: true }),
    source: f.enum('Quelle', { values: { own: 'Selbst abgelesen', metering: 'Messdienst', tenant: 'Mieter', supplier: 'Versorger' }, required: true }),
    // the tenancy may be archived later: the reading stays
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', loose: true }), corrects: f.ref('Korrigiert', { ref: 'meter_reading' }), cancel_reason: f.text('Korrigiert, weil'),
    document_ref: f.doc('Beleg (DMS)'), note: f.text('Notiz'),
  } },
};
