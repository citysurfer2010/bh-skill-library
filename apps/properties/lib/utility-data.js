'use strict';
/** Collects what the calculation needs for one agreement and period, and the stored versions of a period. */
const { all, one } = require('./db');
const { overlap } = require('./dates');
const { taxExpected, statementExpected, living } = require('./computed');
const { COST_TYPES } = require('./model/masters');
const { fail } = require('./errors');

function gather(agreement, period) {
  const units = all(`SELECT au.unit, au.role, au.valid_from AS "from", au.valid_to AS "to", u.unit_no, u.building, u.kind AS kind_key, u.legal_form, k.label AS kind FROM agreement_unit au JOIN unit u ON u.id = au.unit
    JOIN unit_kinds k ON k.key = u.kind WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY au.id`, agreement.id).map((u) => {
      const own = { id: u.unit, kind: u.kind_key, legal_form: u.legal_form };
      return { ...u, label: `${u.kind} ${u.unit_no}`, statement_required: living(own), tax_expected: taxExpected(own), statement_expected: statementExpected(own) };
    });
  const marks = units.map(() => '?').join(', ') || 'NULL';
  const ids = units.map((u) => u.unit);
  // only statements for exactly this period count; others would need a split nobody has decided
  const statements = all(`SELECT id, unit, period_from AS "from", period_to AS "to", status, source, document_ref, paper_sum_cents, paper_note FROM cost_statement WHERE unit IN (${marks}) AND archived_at IS NULL AND period_from <= ? AND period_to >= ?`, ...ids, period.to, period.from);
  const exact = statements.filter((s) => s.from === period.from && s.to === period.to);
  const items = exact.length ? all(`SELECT s.unit, s.source, i.cost_type, coalesce(nullif(trim(i.title), ''), t.label) AS label, t.heating, i.allocatable, i.amount_cents, i.heating_part_cents, i.co2_landlord_cents, i.co2_deducted, i.allocation_key,
    i.total_cents, i.key_share, i.key_total, i.document_ref, s.document_ref AS statement_ref,
    i.id, i.number, i.version, i.external_key, i.paper_cents, t.allocatable AS type_allocatable FROM cost_item i
    JOIN cost_statement s ON s.id = i.cost_statement JOIN cost_types t ON t.key = i.cost_type WHERE i.archived_at IS NULL AND s.id IN (${exact.map(() => '?').join(', ')}) ORDER BY s.unit, t.betrkv_no, i.id`, ...exact.map((s) => s.id)) : [];
  const notices = all(`SELECT unit, valid_from AS "from", valid_to AS "to", annual_cents FROM tax_notice WHERE unit IN (${marks}) AND archived_at IS NULL ORDER BY valid_from`, ...ids);
  const terms = all('SELECT kind, amount_cents, valid_from AS "from", valid_to AS "to" FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY kind, valid_from', agreement.id);
  const degreeDays = all('SELECT * FROM degree_days ORDER BY from_month');
  const exclusions = all('SELECT cost_type, reason FROM cost_exclusion WHERE agreement = ? AND archived_at IS NULL ORDER BY id', agreement.id)
    .map((x) => ({ ...x, label: COST_TYPES.find((c) => c[0] === x.cost_type)?.[1] || x.cost_type }));
  return { exclusions, units, statements: exact, skipped: statements.length - exact.length, items, notices, terms, degree_days: degreeDays };
}

/** Who and where, as written into the statement: tenants of the period and the address of the flat. */
function addressee(agreement, period, units) {
  const tenancy = overlap(period, { from: agreement.start_on, to: agreement.end_on }) || period;
  const tenant_names = all("SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL ORDER BY id", agreement.id)
    .filter((p) => overlap(tenancy, { from: p.valid_from, to: p.valid_to })).map((p) => p.contact_label || p.contact_ref).join(', ');
  const main = units.find((u) => u.role === 'main' || u.role === 'commercial') || units[0];
  const b = main && one('SELECT * FROM building WHERE id = ?', main.building);
  const address = b ? [`${b.street} ${b.house_no || ''}`.trim(), main.unit_no, [b.zip, b.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
  return { tenant_names, address };
}

/** All versions of one period, the running one first. Statements of repair costs alone are a series of their own. */
const versions = (agreementId, p, repairsOnly = false) => all('SELECT * FROM utility_statement WHERE agreement = ? AND period_from = ? AND period_to = ? AND repairs_only = ? AND archived_at IS NULL ORDER BY revision DESC', agreementId, p.from, p.to, repairsOnly ? 1 : 0);
const LINE = ['position', 'kind', 'label', 'base_cents', 'numerator', 'denominator', 'amount_cents', 'way', 'total_cents', 'allocation_key', 'key_share', 'key_total', 'cost_ref', 'document_ref'];
const linesOf = (id) => all(`SELECT ${LINE.join(', ')} FROM utility_line WHERE utility_statement = ? AND archived_at IS NULL ORDER BY position`, id);

/** Only the latest released version of its period leaves the house; a storno leaves nothing. → the row, else a 409 */
function currentRelease(row) {
  if (row.status !== 'released' || row.archived_at) throw fail('Versand, Zugang und Übergabe gibt es nur bei einer freigegebenen Abrechnung', 409);
  const latest = versions(row.agreement, { from: row.period_from, to: row.period_to }, row.repairs_only).find((v) => v.status === 'released');
  if (latest.cancel_reason) throw fail('Diese Abrechnung ist storniert: nichts versenden. Erst neu abrechnen und freigeben.', 409);
  if (latest.id !== row.id) throw fail(`Es gibt eine neuere Fassung: ${latest.number}. Bitte diese verwenden.`, 409);
  return row;
}

module.exports = { gather, addressee, versions, currentRelease, linesOf, LINE };
