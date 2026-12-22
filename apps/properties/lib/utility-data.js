'use strict';
/** Collects what the calculation needs for one agreement and period, and the stored versions of a period. */
const { all, one } = require('./db');
const { overlap } = require('./dates');

function gather(agreement, period) {
  const units = all(`SELECT au.unit, au.role, au.valid_from AS "from", au.valid_to AS "to", u.unit_no, u.building, k.label AS kind FROM agreement_unit au JOIN unit u ON u.id = au.unit
    JOIN unit_kinds k ON k.key = u.kind WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY au.id`, agreement.id).map((u) => ({ ...u, label: `${u.kind} ${u.unit_no}` }));
  const marks = units.map(() => '?').join(', ') || 'NULL';
  const ids = units.map((u) => u.unit);
  // only statements for exactly this period count; others would need a split nobody has decided
  const statements = all(`SELECT id, unit, period_from AS "from", period_to AS "to", status, source FROM cost_statement WHERE unit IN (${marks}) AND archived_at IS NULL AND period_from <= ? AND period_to >= ?`, ...ids, period.to, period.from);
  const exact = statements.filter((s) => s.from === period.from && s.to === period.to);
  const items = exact.length ? all(`SELECT s.unit, s.source, i.cost_type, t.label, t.heating, i.allocatable, i.amount_cents, i.heating_part_cents, i.co2_landlord_cents, i.co2_deducted FROM cost_item i
    JOIN cost_statement s ON s.id = i.cost_statement JOIN cost_types t ON t.key = i.cost_type WHERE i.archived_at IS NULL AND s.id IN (${exact.map(() => '?').join(', ')}) ORDER BY s.unit, t.betrkv_no, i.id`, ...exact.map((s) => s.id)) : [];
  const notices = all(`SELECT unit, valid_from AS "from", valid_to AS "to", annual_cents FROM tax_notice WHERE unit IN (${marks}) AND archived_at IS NULL ORDER BY valid_from`, ...ids);
  const terms = all('SELECT kind, amount_cents, valid_from AS "from", valid_to AS "to" FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY kind, valid_from', agreement.id);
  const degreeDays = all('SELECT * FROM degree_days ORDER BY from_month');
  return { units, statements: exact, skipped: statements.length - exact.length, items, notices, terms, degree_days: degreeDays };
}

/** Who and where, as written into the statement: tenants of the period and the address of the flat. */
function addressee(agreement, period, units) {
  const tenancy = overlap(period, { from: agreement.start_on, to: agreement.end_on }) || period;
  const tenant_names = all("SELECT * FROM agreement_party WHERE agreement = ? AND role <> 'guarantor' AND archived_at IS NULL ORDER BY id", agreement.id)
    .filter((p) => overlap(tenancy, { from: p.valid_from, to: p.valid_to })).map((p) => p.contact_label || p.contact_ref).join(', ');
  const main = units.find((u) => u.role === 'main' || u.role === 'commercial') || units[0];
  const b = main && one('SELECT * FROM building WHERE id = ?', main.building);
  const address = b ? [`${b.street} ${b.house_no || ''}`.trim(), main.unit_no, [b.zip, b.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
  return { tenant_names, address };
}

/** All versions of one period, the running one first. */
const versions = (agreementId, p) => all('SELECT * FROM utility_statement WHERE agreement = ? AND period_from = ? AND period_to = ? AND archived_at IS NULL ORDER BY revision DESC', agreementId, p.from, p.to);
const linesOf = (id) => all('SELECT position, kind, label, base_cents, numerator, denominator, amount_cents, way FROM utility_line WHERE utility_statement = ? AND archived_at IS NULL ORDER BY position', id);

module.exports = { gather, addressee, versions, linesOf };
