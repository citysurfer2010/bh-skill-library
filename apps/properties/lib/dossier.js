'use strict';
/** Everything around one unit, building or property: the related lists, each entry a full record. */
const { all, one } = require('./db');
const { resolve } = require('./values');
const { present } = require('./present');
const { today } = require('./dates');
const events = require('./events');
const { fail } = require('./errors');
const { unitsOf, accountOf, dayOf } = require('./computed');
const { depositDossier, depositsOf, onAccount } = require('./dossier-deposit');
const meterState = require('./meter-state');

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
      terms: keep('term', rows('term', 'agreement', [a.id], 'kind, valid_from DESC')), exclusions: keep('cost_exclusion', rows('cost_exclusion', 'agreement', [a.id])),
      repairs: keep('repair_decision', rows('repair_decision', 'agreement', [a.id], 'done_on DESC')).filter((d) => d.unit === u.number), statements: keep('utility_statement', rows('utility_statement', 'agreement', [a.id], 'period_from DESC')), deposits: keep('deposit', depositsOf([a.id])) };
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
    agreements, deposits: agreements.flatMap((a) => a.deposits), charges: keep('charge', rows('charge', 'unit', [u.id], 'valid_from DESC')), tax_notices: keep('tax_notice', rows('tax_notice', 'unit', [u.id], 'valid_from DESC')),
    meters: keep('meter', rows('meter', 'unit', [u.id], 'kind, meter_no')), repairs: agreements.flatMap((a) => a.repairs), costs, ...money(targets, trail), roles: keep('property_role', onTargets('property_role', { property: [p.id], building: [b.id], unit: [u.id] })),
    links: keep('link', onTargets('link', { property: [p.id], building: [b.id], unit: [u.id], agreement: targets.agreement })), parts: keep('unit', rows('unit', 'belongs_to', [u.id], 'unit_no')),
    events: events.list(trail),
  };
}

const agreementsOf = (unitIds) => rows('agreement', 'id', rows('agreement_unit', 'unit', unitIds).map((m) => m.agreement), 'start_on DESC');

/** Who manages the property today. */
const managersOf = (propertyId) => [...new Set(all("SELECT * FROM property_role WHERE property = ? AND role = 'manager' AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?) ORDER BY id",
  propertyId, today(), today()).map((r) => present('property_role', r).title))];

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
    meters: keep('meter', onTargets('meter', { building: targets.building, unit: units.map((u) => u.id) })),
    agreements: keep('agreement', agreementsOf(units.map((u) => u.id))), ...money(targets, trail), roles: keep('property_role', onTargets('property_role', targets)),
    links: keep('link', onTargets('link', targets)), managers: managersOf(property.id), events: events.list(trail),
  };
}

/** Records of one table as they are shown, their history joining the trail. */
const keeper = (trail) => (key, list) => list.map((r) => { trail.push([key, r.id]); return present(key, r); });
const unique = (ids) => [...new Set(ids.filter((id) => id !== null))];

/** The units with their buildings and properties. */
function placesOfUnits(keep, unitIds) {
  const units = rows('unit', 'id', unitIds, 'unit_no');
  const buildings = rows('building', 'id', unique(units.map((u) => u.building)));
  return { units, buildings, properties: rows('property', 'id', unique(buildings.map((b) => b.property))) };
}

function agreementDossier(ref) {
  const a = resolve('agreement', ref);
  const trail = [['agreement', a.id]];
  const keep = keeper(trail);
  const memberships = rows('agreement_unit', 'agreement', [a.id]);
  const { units, buildings, properties } = placesOfUnits(keep, memberships.map((m) => m.unit));
  const ids = (list) => list.map((x) => x.id);
  const places = { property: ids(properties), building: ids(buildings), unit: ids(units) };
  const assignments = onTargets('account_assignment', { ...places, agreement: [a.id] });
  const on = dayOf(a);
  const main = unitsOf(a, on)[0];
  const effective = ['rent', 'deposit'].map((purpose) => accountOf(a, main, purpose, on)?.number).filter(Boolean);
  const accountIds = unique([...rows('account_assignment', 'agreement', [a.id]).map((z) => z.bank_account), ...effective.map((n) => resolve('bank_account', n).id)]);
  return {
    record: present('agreement', a), agreement_units: keep('agreement_unit', memberships), units: keep('unit', units), buildings: keep('building', buildings), properties: keep('property', properties),
    parties: keep('agreement_party', rows('agreement_party', 'agreement', [a.id])), terms: keep('term', rows('term', 'agreement', [a.id], 'kind, valid_from DESC')),
    statements: keep('utility_statement', rows('utility_statement', 'agreement', [a.id], 'period_from DESC, revision DESC')),
    exclusions: keep('cost_exclusion', rows('cost_exclusion', 'agreement', [a.id])), repairs: keep('repair_decision', rows('repair_decision', 'agreement', [a.id], 'done_on DESC')),
    contracts: keep('contract', onTargets('contract', places)), assignments: keep('account_assignment', assignments), accounts: keep('bank_account', rows('bank_account', 'id', accountIds)),
    meters: keep('meter', rows('meter', 'unit', places.unit, 'kind, meter_no')).map((m) => ({ ...m, consumption: meterState.consumptionOf(meterState.chainOf(resolve('meter', m.number)), a) })),
    links: keep('link', onTargets('link', { agreement: [a.id] })), deposits: keep('deposit', depositsOf([a.id])), events: events.list(trail),
  };
}

/** Standing orders that pay one of these obligations, directly or as a further one. */
const ordersOf = (column, ids) => rows('standing_order', 'id', unique([...rows('standing_order', column, ids).map((o) => o.id), ...rows('standing_order_item', column, ids).map((i) => i.standing_order)]), 'valid_from DESC, id DESC');

/** The units a contract or an assignment reaches: the unit itself, all of a building or of a property. */
function reached(target) {
  if (target.unit) return [target.unit];
  const buildings = target.building ? [target.building] : rows('building', 'property', [target.property]).map((b) => b.id);
  return rows('unit', 'building', buildings).map((u) => u.id);
}

function contractDossier(ref) {
  const c = resolve('contract', ref);
  const trail = [['contract', c.id]];
  const keep = keeper(trail);
  const one_ = (key, id) => (id ? keep(key, rows(key, 'id', [id]))[0] || null : null);
  const unit = c.unit ? resolve('unit', c.unit) : null;
  const building = c.building || unit?.building ? resolve('building', c.building || unit.building) : null;
  const running = agreementsOf(reached(c)).filter((a) => !a.draft && (!a.end_on || a.end_on >= today()));
  return {
    record: present('contract', c), unit: one_('unit', unit?.id), building: one_('building', building?.id), property: one_('property', c.property || building?.property),
    account: one_('bank_account', c.pay_account), payee_account: one_('bank_account', c.payee_account),
    standing_orders: keep('standing_order', ordersOf('contract', [c.id])), agreements: keep('agreement', running), managers: managersOf(c.property || building?.property), events: events.list(trail),
  };
}

function accountDossier(ref) {
  const b = resolve('bank_account', ref);
  const trail = [['bank_account', b.id]];
  const keep = keeper(trail);
  const assignments = rows('account_assignment', 'bank_account', [b.id]);
  const of = (key) => keep(key, rows(key, 'id', unique(assignments.map((z) => z[key]))));
  // an agreement uses the account when it is assigned to it or is the one its rent or deposit goes to
  const agreements = all('SELECT * FROM agreement WHERE archived_at IS NULL ORDER BY start_on DESC').filter((a) => {
    const on = dayOf(a); const main = unitsOf(a, on)[0];
    return assignments.some((z) => z.agreement === a.id) || ['rent', 'deposit'].some((purpose) => accountOf(a, main, purpose, on)?.number === b.number);
  });
  const paying = (key) => keep(key, rows(key, 'pay_account', [b.id]));
  // the versions of house money follow their contract
  const chargesOf = (contracts) => keep('charge', rows('charge', 'contract', contracts.map((c) => c.id)));
  const receiving = (key) => keep(key, rows(key, 'payee_account', [b.id]));
  const orders = (column) => keep('standing_order', rows('standing_order', column, [b.id], 'valid_from DESC, id DESC'));
  const held = onAccount(b.id, b.number);
  held.rows.forEach((d) => trail.push(['deposit', d.id]));
  return {
    deposits: held.deposits, deposit_balance_cents: held.deposit_balance_cents,
    record: present('bank_account', b), assignments: keep('account_assignment', assignments), properties: of('property'), buildings: of('building'), units: of('unit'),
    agreements: keep('agreement', agreements), contracts: paying('contract'), charges: chargesOf(rows('contract', 'pay_account', [b.id])), tax_notices: paying('tax_notice'),
    incoming: { contracts: receiving('contract'), tax_notices: receiving('tax_notice') }, standing_orders: [...orders('pay_account'), ...orders('payee_account')], events: events.list(trail),
  };
}

function meterDossier(ref) {
  const m = resolve('meter', ref);
  const trail = [['meter', m.id]];
  const keep = keeper(trail);
  const unit = m.unit ? resolve('unit', m.unit) : null;
  const building = resolve('building', m.building || unit.building);
  const neighbour = (row) => (row ? present('meter', row) : null);
  return {
    record: present('meter', m), unit: unit ? present('unit', unit) : null, building: present('building', building),
    readings: keep('meter_reading', all('SELECT * FROM meter_reading WHERE meter = ? ORDER BY read_on DESC, id DESC', m.id)),
    predecessor: neighbour(m.predecessor ? resolve('meter', m.predecessor) : null), successor: neighbour(one('SELECT * FROM meter WHERE predecessor = ? AND archived_at IS NULL', m.id)),
    tenancies: meterState.tenancies(m), events: events.list(trail),
  };
}

const DOSSIERS = { meter: meterDossier, deposit: depositDossier, agreement: agreementDossier, contract: contractDossier, bank_account: accountDossier, property: placeDossier, building: placeDossier, unit: unitDossier };

/** Head, details and related lists of one record in one answer. */
function dossier(object, ref) {
  if (!Object.hasOwn(DOSSIERS, object)) throw fail('Kein Datensatz mit eigener Seite', 404);
  if (['property', 'building'].includes(object)) return placeDossier(resolve(object, ref).number);
  return DOSSIERS[object](ref);
}

module.exports = { unitDossier, placeDossier, dossier };
