'use strict';
/** A stored row → what the page and the tools get: references as numbers with their titles, IBAN readable. */
const { one } = require('./db');
const { OBJECTS } = require('./model');
const { ibanGroups, ibanShort } = require('./format');
const { computed } = require('./computed');
const { agreementStatus, nextCancel, today } = require('./dates');

const USAGE_NOW = { rented: 'Vermietet', own_use: 'Eigennutzung', vacant: 'Leerstand' };

/** A running agreement makes a unit rented, whatever is entered; without one it is in own use or vacant. */
function usageNow(row, on = today()) {
  const rented = !!one('SELECT 1 FROM occupancy WHERE unit = ? AND from_d <= ? AND to_d >= ?', row.id, on, on);
  const usage_now = rented ? 'rented' : row.usage === 'own_use' ? 'own_use' : 'vacant';
  return { usage_now, usage_now_label: USAGE_NOW[usage_now] };
}

function present(key, row) {
  const o = OBJECTS[key];
  const out = { object: key, id: row.id, number: row.number, title: o.title(row), archived: !!row.archived_at, version: row.version,
    external_key: row.external_key, created_at: row.created_at, updated_at: row.updated_at, labels: {} };
  for (const [name, d] of Object.entries(o.fields)) {
    let v = row[name];
    if (v !== null && d.type === 'ref') {
      const other = one(`SELECT * FROM "${d.ref}" WHERE id = ?`, v);
      out.labels[name] = OBJECTS[d.ref].title(other);
      v = other.number;
    } else if (v !== null && d.type === 'bool') v = !!v;
    else if (v !== null && d.type === 'enum') out.labels[name] = d.values[v];
    else if (v !== null && d.type === 'master') out.labels[name] = one(`SELECT label FROM ${d.master} WHERE key = ?`, v)?.label || v;
    else if (v !== null && d.type === 'iban') { out.iban_short = ibanShort(v); v = ibanGroups(v); }
    out[name] = v;
  }
  if (key === 'agreement') out.status_label = agreementStatus(row);
  Object.assign(out, computed(key, row));
  if (key === 'unit') Object.assign(out, usageNow(row));
  // after a notice there is no further date to watch
  if (key === 'contract') out.next_cancel = row.terminated_on ? null : nextCancel(row);
  return out;
}

module.exports = { present, usageNow };
