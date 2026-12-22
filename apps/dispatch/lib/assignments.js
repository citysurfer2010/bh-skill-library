'use strict';
/** What a shipment can belong to: the open cases (BH Vorgänge) and our flats (BH Finanzen). One app being away leaves the other list usable. */
const apps = require('./apps');

async function options(user) {
  const [cases, units] = await Promise.allSettled([apps.get('cases', '/cases?limit=500', user), apps.get('finance', '/units', user)]);
  const list = (r, map) => (r.status === 'fulfilled' ? { items: (r.value.items || []).map(map), error: '' } : { items: [], error: r.reason.message });
  return {
    cases: list(cases, (c) => ({ value: c.number, label: `${c.number} · ${c.title}`, hint: c.status_label || '' })),
    units: list(units, (u) => ({ value: u.unit_key, label: u.label })),
  };
}

module.exports = { options };
