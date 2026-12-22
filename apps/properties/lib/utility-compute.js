'use strict';
/** What a statement says: computed anew (compute) or read from the released version (frozen). */
const { one } = require('./db');
const { yes } = require('./values');
const { calculate } = require('./utility-calc');
const { gather, addressee, linesOf, LINE } = require('./utility-data');
const { addMonths, today } = require('./dates');
const { cancelled } = require('./model/schema-sql');
const { OBJECTS } = require('./model');
const repairsOf = require('./repairs');
const { HEATING_GROUP, SOURCES } = require('./utility-checks');
const { fail } = require('./errors');

const amount = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw fail(`${label}: Betrag in ganzen Cent`);
  return n;
};

const HEATING_OPEN = 'Am Mietverhältnis fehlt die Angabe zu den Heizkosten (Vorauszahlung, Pauschale oder Inklusivmiete).';
const NOTHING = { days: 0, period_days: 0, part_year: false, scheduled: false, lines: [], costs_cents: 0, tax_cents: 0, co2_cents: 0, prepayments_cents: 0, prepayments_calculated_cents: 0,
  result_cents: null, warnings: [], blockers: [], invalid: [], informational: [], documents: [], missing_costs: [],
  heating_twice: [], heating_choice_needed: false };
const PAST_DEADLINE = 'Die Abrechnungsfrist ist abgelaufen: Eine Nachzahlung kann in der Regel nicht mehr verlangt werden (§ 556 Abs. 3 BGB); ein Guthaben bleibt geschuldet.';

const sourceLabel = (source) => SOURCES[source] || null;
/** Two sources bill the heating: what each of them comes to, so that a person can choose. */
function heatingSources(input, found) {
  if (!found.length) return [];
  const without = calculate({ ...input, items: input.items.filter((i) => !HEATING_GROUP.includes(i.cost_type)), heating_override: null, hot_water_override: null, heating_method: null });
  return Object.keys(SOURCES).filter((s) => found.includes(s)).map((source) => {
    const out = calculate({ ...input, heating_source: source });
    return { source, label: SOURCES[source], amount_cents: out.costs_cents - without.costs_cents, result_cents: out.result_cents };
  });
}

/** What the figures of a statement add up to; the repair section never changes the result. */
function totals(lines, result) {
  const repairs = lines.filter((l) => l.kind === 'repair').reduce((s, l) => s + l.amount_cents, 0);
  return { repairs_cents: repairs, total_cents: result === null && !repairs ? null : (result || 0) + repairs };
}

/** What the agreement and the papers say beside the figures. → nothing, adds to the lists of result */
function hints(agreement, data, result, settle) {
  if (agreement.operating_costs_clause === 'no' && settle.operating) result.warnings.push('Laut Mietverhältnis ist im Vertrag keine Umlage der Betriebskosten vereinbart.');
  if (settle.heating && data.items.some((i) => i.heating && i.allocatable && !i.document_ref && !i.statement_ref)) {
    result.warnings.push('Für die Heizkosten ist kein Beleg (Heizkostenabrechnung) hinterlegt.');
  }
}

/** Everything computed anew; what the query does not say comes from the stored version `base`. */
function compute(agreement, period, query, base, repairs) {
  const given = (name) => query[name] !== undefined;
  const paid = given('paid_override_cents') ? amount(query.paid_override_cents, 'Tatsächlich gezahlt') : base?.paid_override_cents ?? null;
  const heating = given('heating_override_cents') ? amount(query.heating_override_cents, 'Heizkostenanteil') : base?.heating_override_cents ?? null;
  const hot = given('hot_water_override_cents') ? amount(query.hot_water_override_cents, 'Warmwasser laut Ablesung') : base?.hot_water_override_cents ?? null;
  const cold = given('cold_water_override_cents') ? amount(query.cold_water_override_cents, 'Kaltwasser laut Ablesung') : base?.cold_water_override_cents ?? null;
  const method = given('heating_method') ? query.heating_method || null : base?.heating_method ?? null;
  if (method && !OBJECTS.utility_statement.fields.heating_method.values[method]) throw fail('Heizkosten-Methode ist reading, degree_days oder days');
  const source = given('heating_source') ? query.heating_source || null : base?.heating_source ?? null;
  if (source && !OBJECTS.utility_statement.fields.heating_source.values[source]) throw fail('heating_source ist weg, meter oder own');
  const without = given('heating_override_co2_deducted') ? yes(query.heating_override_co2_deducted) : !!base?.heating_override_co2_deducted;
  const repairsOnly = given('repairs_only') ? yes(query.repairs_only) : !!base?.repairs_only;
  const settle = { operating: !repairsOnly && agreement.utility_arrangement === 'prepayment', heating: !repairsOnly && agreement.heating_arrangement === 'prepayment' };
  const data = gather(agreement, period);
  const input = repairsOnly ? null : { period, agreement: { from: agreement.start_on, to: agreement.end_on }, ...data, settle, paid_override: paid, heating_override: heating, hot_water_override: hot, cold_water_override: cold, heating_method: method, heating_source: source, heating_override_co2_deducted: without };
  const result = repairsOnly ? { ...NOTHING, lines: [], warnings: [], blockers: [], invalid: [], informational: [], documents: [], missing_costs: [] } : calculate(input);
  const settled = settle.operating || settle.heating;
  const block = (text) => { result.blockers.push(text); result.documents.push(text); };
  if (!repairsOnly && !agreement.heating_arrangement) block(HEATING_OPEN);
  if (settled && data.statements.some((s) => s.paper_note)) result.warnings.push('Beim Einlesen der Hausgeldabrechnung blieb etwas offen, siehe „Berechnung prüfen“.');
  if (data.skipped && settled) result.warnings.push('Hausgeldabrechnungen mit anderem Zeitraum werden nicht mitgerechnet.');
  if (agreement.draft) result.blockers.push('Das Mietverhältnis ist noch ein Entwurf.');
  if (!data.units.length) block('Dem Mietverhältnis ist keine Einheit zugeordnet.');
  // without an advance the whole costs would be asked for, without anybody having said that nothing was paid
  if (settled && result.days && !result.lines.some((l) => l.kind === 'prepayment')) {
    block('Eine Vorauszahlung ist vereinbart, aber es gibt weder eine Position noch einen gezahlten Betrag. Position erfassen oder „Tatsächlich gezahlt“ eintragen (0 ist möglich).');
  }
  if (settled) hints(agreement, data, result, settle);
  // accepted repairs: their own section after the result
  if (settled || repairsOnly) {
    const own = repairsOf.lines(agreement, period, repairsOnly);
    result.lines.push(...own.map((l, i) => ({ ...l, position: result.lines.length + i + 1 })));
    if (repairsOnly && !own.length) { const text = 'Für diesen Zeitraum ist keine Reparatur übernommen.'; result.blockers.push(text); result.invalid.push(text); }
  }
  if (repairs) repairsOf.notes(agreement, period, repairs, result);
  if (one(`SELECT 1 FROM utility_statement s WHERE agreement = ? AND repairs_only = ? AND archived_at IS NULL AND period_from <= ? AND period_to >= ? AND NOT (period_from = ? AND period_to = ?) AND NOT ${cancelled('s')}`,
    agreement.id, repairsOnly ? 1 : 0, period.to, period.from, period.from, period.to)) {
    result.blockers.push('Es gibt eine Abrechnung mit überschneidendem Zeitraum.');
  }
  const deadline = addMonths(period.to, 12);
  const late = deadline < today() && result.result_cents > 0;
  if (late) result.warnings.push(PAST_DEADLINE);
  const needsCo2 = settle.heating && data.items.some((i) => i.heating && i.allocatable) && result.lines.some((l) => l.kind !== 'repair');
  const { informational, heating_twice, ...shown } = result;
  const notices = [...shown.blockers.map((text) => ({ severity: 'blocking', text })), ...shown.warnings.map((text) => ({ severity: informational.includes(text) ? 'info' : 'warning', text }))];
  return { ...shown, heating_sources: input ? heatingSources(input, heating_twice) : [], heating_source_label: sourceLabel(source), ...totals(shown.lines, shown.result_cents), notices, ...addressee(agreement, period, data.units), settled: settle, repairs_only: repairsOnly, needs_co2_check: needsCo2, deadline, late,
    paid_override_cents: paid, heating_override_cents: heating, hot_water_override_cents: hot, cold_water_override_cents: cold, heating_method: method, heating_source: source, heating_override_co2_deducted: without };
}

/** Does the stored draft still say what the calculation says? */
const SHOWN = LINE;
const picture = (lines, s) => JSON.stringify([lines.map((l) => SHOWN.map((k) => l[k] ?? '')), s.result_cents, s.tenant_names || '', s.address || '', s.heating_method || '']);
const differs = (fresh, row) => picture(fresh.lines, fresh) !== picture(linesOf(row.id), row);

/** The fixed state of a released version, read from what was stored then. */
function frozen(row) {
  const lines = linesOf(row.id);
  const sum = (kinds) => lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount_cents, 0);
  return { released: true, lines, costs_cents: sum(['cost', 'heating']), tax_cents: sum(['tax']), co2_cents: -sum(['co2']) || 0, prepayments_cents: -sum(['prepayment']) || 0, result_cents: row.result_cents,
    ...totals(lines, row.result_cents), repairs_only: !!row.repairs_only, deadline: addMonths(row.period_to, 12),
    tenant_names: row.tenant_names || '', address: row.address || '', heating_method: row.heating_method, heating_source: row.heating_source, heating_source_label: sourceLabel(row.heating_source), heating_sources: [], heating_choice_needed: false, warnings: [], blockers: [], notices: [], documents: [], missing_costs: [],
    cancelled: !!row.cancel_reason, cancel_reason: row.cancel_reason, corrects: row.corrects ? one('SELECT number FROM utility_statement WHERE id = ?', row.corrects).number : null };
}

module.exports = { compute, frozen, differs, PAST_DEADLINE };
