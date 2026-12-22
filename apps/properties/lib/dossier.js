'use strict';
/** Everything around one unit, building or property: the related lists, each entry a full record. */
const { all, one } = require('./db');
const { resolve } = require('./values');
const { present } = require('./present');
const events = require('./events');

const marks = (ids) => ids.map(() => '?').join(', ') || 'NULL';
const rows = (table, column, ids, order = 'id') => all(`SELECT * FROM "${table}" WHERE "${column}" IN (${marks(ids)}) AND archived_at IS NULL ORDER BY ${order}`, ...ids);

/** Rows of a table that hang on any of the given targets { property: [ids], unit: [ids], … } */
function onTargets(table, targets) {
  const parts = Object.entries(targets).filter(([, ids]) => ids.length);
  if (!parts.length) return [];
  return all(`SELECT * FROM "${table}" WHERE archived_at IS NULL AND (${parts.map(([c, ids]) => `"${c}" IN (${marks(ids)})`).join(' OR ')}) ORDER BY id`, ...parts.flatMap(([, ids]) => ids));
}

function money(targets, trail) {
  const keep = (key, list) => list.map((r) => { trail.push([key, r.id]); return present(key, r); });
  const assignments = keep('account_assignment', onTargets('account_assignment', targets));
  const accounts = rows('bank_account', 'number', assignments.map((a) => a.bank_account));
  return {
    contracts: keep('contract', onTargets('contract', { property: targets.property || [], building: targets.building || [], unit: targets.unit || [] })),
    assignments, accounts: keep('bank_account', accounts),
  };
}

function unitDossier(ref) {
  const u = resolve('unit', ref);
  const b = one('SELECT * FROM building WHERE id = ?', u.building);
  const p = one('SELECT * FROM property WHERE id = ?', b.property);
  const trail = [['unit', u.id]];
  const keep = (key, list) => list.map((r) => { trail.push([key, r.id]); return present(key, r); });
  const memberships = rows('agreement_unit', 'unit', [u.id]);
  const agreementRows = rows('agreement', 'id', memberships.map((m) => m.agreement), 'start_on DESC');
  const agreements = agreementRows.map((a) => {
    trail.push(['agreement', a.id]);
    return { ...present('agreement', a), units: keep('agreement_unit', rows('agreement_unit', 'agreement', [a.id])), parties: keep('agreement_party', rows('agreement_party', 'agreement', [a.id])),
      terms: keep('term', rows('term', 'agreement', [a.id], 'kind, valid_from DESC')), statements: keep('utility_statement', rows('utility_statement', 'agreement', [a.id], 'period_from DESC')) };
  });
  const costs = rows('cost_statement', 'unit', [u.id], 'period_from DESC').map((s) => {
    trail.push(['cost_statement', s.id]);
    const items = keep('cost_item', rows('cost_item', 'cost_statement', [s.id]));
    const sum = (list) => list.reduce((n, i) => n + i.amount_cents, 0);
    return { ...present('cost_statement', s), items, sum_cents: sum(items), allocatable_cents: sum(items.filter((i) => i.allocatable)) };
  });
  const targets = { property: [p.id], building: [b.id], unit: [u.id], agreement: agreementRows.map((a) => a.id) };
  return {
    unit: present('unit', u), building: present('building', b), property: present('property', p),
    agreements, charges: keep('charge', rows('charge', 'unit', [u.id], 'valid_from DESC')), tax_notices: keep('tax_notice', rows('tax_notice', 'unit', [u.id], 'valid_from DESC')),
    costs, ...money(targets, trail), roles: keep('property_role', onTargets('property_role', { property: [p.id], building: [b.id], unit: [u.id] })),
    links: keep('link', onTargets('link', { property: [p.id], unit: [u.id], agreement: targets.agreement })), events: events.list(trail),
  };
}

/** A property or a building with its units, roles, contracts and accounts. */
function placeDossier(ref) {
  const key = /^B-/i.test(String(ref)) ? 'building' : 'property';
  const row = resolve(key, ref);
  const property = key === 'property' ? row : one('SELECT * FROM property WHERE id = ?', row.property);
  const buildings = key === 'building' ? [row] : rows('building', 'property', [row.id], 'street, house_no');
  const units = rows('unit', 'building', buildings.map((b) => b.id), 'unit_no');
  const targets = { property: [property.id], building: buildings.map((b) => b.id) };
  const trail = [[key, row.id]];
  const keep = (k, list) => list.map((r) => { trail.push([k, r.id]); return present(k, r); });
  return {
    record: present(key, row), property: present('property', property), buildings: buildings.map((b) => present('building', b)), units: units.map((u) => present('unit', u)),
    ...money(targets, trail), roles: keep('property_role', onTargets('property_role', targets)), links: keep('link', onTargets('link', { property: [property.id] })), events: events.list(trail),
  };
}

module.exports = { unitDossier, placeDossier };
