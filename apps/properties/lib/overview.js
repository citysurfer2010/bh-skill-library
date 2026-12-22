'use strict';
/** The start page (units with tenant, money and gaps) and the buildings view. */
const { all, one } = require('./db');
const { today, agreementStatus, uncovered } = require('./dates');
const { only } = require('./values');
const { present } = require('./present');
const page = require('./page');

const current = (table, column, id, on) => all(`SELECT * FROM ${table} WHERE ${column} = ? AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)`, id, on, on);

/** The agreement running for a unit today, else the next one. */
function agreementOf(unitId, on) {
  const rows = all(`SELECT a.*, au.role AS au_role, au.valid_from AS au_from, au.valid_to AS au_to FROM agreement a JOIN agreement_unit au ON au.agreement = a.id
    WHERE au.unit = ? AND a.archived_at IS NULL AND au.archived_at IS NULL AND coalesce(a.draft, 0) = 0 ORDER BY a.start_on`, unitId);
  const live = rows.filter((r) => (!r.end_on || r.end_on >= on) && (!r.au_to || r.au_to >= on));
  return live.find((r) => r.start_on <= on) || live[0] || null;
}

function gapsOf(u, agreement, on) {
  const year = Number(on.slice(0, 4)) - 1;
  const gaps = [];
  if (!one('SELECT 1 FROM tax_notice WHERE unit = ? AND archived_at IS NULL AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)', u.id, `${year}-12-31`, `${year}-01-01`)) gaps.push(`Grundsteuer ${year} fehlt`);
  if (agreement) {
    const rents = all("SELECT valid_from AS \"from\", valid_to AS \"to\" FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL", agreement.id);
    if (rents.length && agreement.start_on <= on && uncovered(rents, { from: agreement.start_on, to: on }).length) gaps.push('Lücke in der Kaltmiete');
  }
  if (u.usage === 'rented' || (agreement && agreement.start_on <= on)) {
    if (!agreement) gaps.push('Mietverhältnis fehlt');
    else if (!one("SELECT 1 FROM term WHERE agreement = ? AND kind IN ('cold_rent', 'flat_fee', 'parking') AND archived_at IS NULL", agreement.id)) gaps.push('Miete fehlt');
    if (u.kind === 'flat') {
      const cs = one('SELECT status FROM cost_statement WHERE unit = ? AND archived_at IS NULL AND period_from <= ? AND period_to >= ?', u.id, `${year}-12-31`, `${year}-01-01`);
      if (!cs) gaps.push(`Hausgeldabrechnung ${year} fehlt`);
      else if (cs.status !== 'complete') gaps.push(`Hausgeldabrechnung ${year} unvollständig`);
    }
  }
  return gaps;
}

function rowOf(u, on) {
  const b = one('SELECT * FROM building WHERE id = ?', u.building);
  const a = agreementOf(u.id, on);
  const terms = a ? current('term', 'agreement', a.id, on < a.start_on ? a.start_on : on) : [];
  const sum = (kinds) => { const hit = terms.filter((t) => kinds.includes(t.kind)); return hit.length ? hit.reduce((s, t) => s + t.amount_cents, 0) : null; };
  const kinds = rentKinds(a);
  const charges = current('charge', 'unit', u.id, on);
  const tenants = a ? current('agreement_party', 'agreement', a.id, on < a.start_on ? a.start_on : on).filter((p) => p.role !== 'guarantor') : [];
  const shown = present('unit', u);
  return {
    ...shown, usage: shown.usage_now, labels: { ...shown.labels, usage: shown.usage_now_label }, address: `${b.street} ${b.house_no || ''}`.trim(), city: b.city, building_number: b.number,
    tenants: tenants.map((p) => p.contact_label || p.contact_ref).join(', '), agreement: a?.number || null, agreement_status: a ? agreementStatus(a, on) : null,
    cold_rent_cents: sum(kinds.rent), advance_cents: sum(kinds.advance), end_on: a?.end_on || null,
    house_money_cents: charges.length ? charges.reduce((s, c) => s + c.amount_cents, 0) : null, gaps: gapsOf(u, a, on),
  };
}

/**
 * The rent is shown once: a parking space or cellar that belongs to a flat's agreement shows only its own parking rent,
 * the flat shows the cold rent (with the parking rent only when no parking unit of its own is listed).
 */
function rentKinds(a) {
  if (!a) return { rent: [], advance: [] };
  const others = all('SELECT role FROM agreement_unit WHERE agreement = ? AND archived_at IS NULL', a.id).map((r) => r.role);
  const extra = a.au_role !== 'main' && a.au_role !== 'commercial' && others.some((r) => r === 'main' || r === 'commercial');
  if (extra) return { rent: a.au_role === 'parking' ? ['parking'] : [], advance: [] };
  return { rent: others.includes('parking') && a.au_role !== 'parking' ? ['cold_rent'] : ['cold_rent', 'parking'], advance: ['service_advance', 'heating_advance'] };
}

/** query: q, kind, usage, building, gaps=1, limit */
function overview(query = {}) {
  only(query, ['q', 'kind', 'usage', 'building', 'gaps', 'limit']);
  const on = today();
  const words = String(query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const items = all('SELECT u.* FROM unit u JOIN building b ON b.id = u.building WHERE u.archived_at IS NULL ORDER BY b.street, b.house_no, u.unit_no')
    .map((u) => rowOf(u, on))
    .filter((r) => (!query.kind || r.kind === query.kind) && (!query.usage || r.usage === query.usage) && (!query.building || r.building_number === String(query.building).toUpperCase()) && (query.gaps !== '1' || r.gaps.length))
    .filter((r) => words.every((w) => `${r.number} ${r.unit_no} ${r.address} ${r.city || ''} ${r.tenants} ${r.location || ''}`.toLowerCase().includes(w)));
  return page(items, query.limit);
}

/** Properties with their buildings; unit counts. */
function portfolio() {
  const buildings = all('SELECT * FROM building WHERE archived_at IS NULL ORDER BY street, house_no').map((b) => ({ ...present('building', b), property_id: b.property,
    units: one('SELECT count(*) AS n FROM unit WHERE building = ? AND archived_at IS NULL', b.id).n }));
  return { items: all('SELECT * FROM property WHERE archived_at IS NULL ORDER BY name').map((p) => ({ ...present('property', p), buildings: buildings.filter((b) => b.property_id === p.id) })) };
}

module.exports = { overview, portfolio };
