'use strict';
/**
 * Service charge settlement of one agreement and period: preview, draft and release. A released version never changes;
 * a correction is a new version that points at it. Release computes again and takes only what the draft shows.
 */
const { one, run, nowIso } = require('./db');
const { resolve, only, yes, validDay } = require('./values');
const { present } = require('./present');
const records = require('./records');
const events = require('./events');
const { calculate } = require('./utility-calc');
const { gather, addressee, versions, linesOf } = require('./utility-data');
const { addDays, addMonths } = require('./dates');
const { OBJECTS } = require('./model');
const { cancelled } = require('./model/schema-sql');
const { TEXT_MAX } = require('./model/fields');
const { fail } = require('./errors');

const STALE = 'Entwurf veraltet, bitte neu speichern';
const INPUTS = ['year', 'period_from', 'period_to', 'paid_override_cents', 'heating_override_cents', 'heating_method', 'heating_override_co2_deducted', 'correct'];

function periodOf(q) {
  let from = q.period_from; let to = q.period_to;
  if (!from && !to && /^(19|20|21)\d{2}$/.test(String(q.year ?? ''))) { from = `${q.year}-01-01`; to = `${q.year}-12-31`; }
  if (!from || !to) throw fail('Bitte ein Jahr (year) oder period_from und period_to angeben (Zeitraum)');
  if (!validDay(String(from)) || !validDay(String(to))) throw fail('Zeitraum: Datum als JJJJ-MM-TT, das es gibt');
  if (to < from) throw fail('Der Zeitraum endet vor seinem Beginn');
  if (to > addDays(addMonths(from, 12), -1)) throw fail('Ein Abrechnungszeitraum hat höchstens 12 Monate');
  return { from, to };
}

const amount = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw fail(`${label}: Betrag in ganzen Cent`);
  return n;
};

/** Everything computed anew; what the query does not say comes from the stored version `base`. */
function compute(agreement, period, query, base) {
  const given = (name) => query[name] !== undefined;
  const paid = given('paid_override_cents') ? amount(query.paid_override_cents, 'Tatsächlich gezahlt') : base?.paid_override_cents ?? null;
  const heating = given('heating_override_cents') ? amount(query.heating_override_cents, 'Heizkostenanteil') : base?.heating_override_cents ?? null;
  const method = given('heating_method') ? query.heating_method || null : base?.heating_method ?? null;
  if (method && !OBJECTS.utility_statement.fields.heating_method.values[method]) throw fail('Heizkosten-Methode ist reading, degree_days oder days');
  const without = given('heating_override_co2_deducted') ? yes(query.heating_override_co2_deducted) : !!base?.heating_override_co2_deducted;
  const data = gather(agreement, period);
  const result = calculate({ period, agreement: { from: agreement.start_on, to: agreement.end_on }, ...data, paid_override: paid, heating_override: heating, heating_method: method, heating_override_co2_deducted: without });
  if (data.skipped) result.warnings.push('Hausgeldabrechnungen mit anderem Zeitraum werden nicht mitgerechnet.');
  if (agreement.draft) result.blockers.push('Das Mietverhältnis ist noch ein Entwurf.');
  if (one(`SELECT 1 FROM utility_statement s WHERE agreement = ? AND archived_at IS NULL AND period_from <= ? AND period_to >= ? AND NOT (period_from = ? AND period_to = ?) AND NOT ${cancelled('s')}`, agreement.id, period.to, period.from, period.from, period.to)) {
    result.blockers.push('Es gibt eine Abrechnung mit überschneidendem Zeitraum.');
  }
  return { ...result, ...addressee(agreement, period, data.units), paid_override_cents: paid, heating_override_cents: heating, heating_method: method, heating_override_co2_deducted: without };
}

/** Does the stored draft still say what the calculation says? */
const SHOWN = ['position', 'kind', 'label', 'base_cents', 'numerator', 'denominator', 'amount_cents', 'way'];
const picture = (lines, s) => JSON.stringify([lines.map((l) => SHOWN.map((k) => l[k] ?? '')), s.result_cents, s.tenant_names || '', s.address || '', s.heating_method || '']);
const differs = (fresh, row) => picture(fresh.lines, fresh) !== picture(linesOf(row.id), row);

/** The fixed state of a released version, read from what was stored then. */
function frozen(row) {
  const lines = linesOf(row.id);
  const sum = (kinds) => lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount_cents, 0);
  return { released: true, lines, costs_cents: sum(['cost', 'heating']), tax_cents: sum(['tax']), co2_cents: -sum(['co2']) || 0, prepayments_cents: -sum(['prepayment']) || 0, result_cents: row.result_cents,
    tenant_names: row.tenant_names || '', address: row.address || '', heating_method: row.heating_method, warnings: [], blockers: [],
    cancelled: !!row.cancel_reason, cancel_reason: row.cancel_reason, corrects: row.corrects ? one('SELECT number FROM utility_statement WHERE id = ?', row.corrects).number : null };
}

const headOf = (agreement, period, list) => ({ agreement: agreement.number, period_from: period.from, period_to: period.to,
  versions: list.map((v) => ({ number: v.number, revision: v.revision, status: v.status, result_cents: v.result_cents, cancelled: !!v.cancel_reason })) });

/** One released version by its number, as it was fixed. */
function fixedVersion(agreement, number) {
  const row = resolve('utility_statement', number);
  if (row.agreement !== agreement.id || row.archived_at || row.status !== 'released') throw fail('Diese freigegebene Fassung gibt es bei diesem Mietverhältnis nicht', 404);
  const period = { from: row.period_from, to: row.period_to };
  return { ...headOf(agreement, period, versions(agreement.id, period)), ...frozen(row), statement: present('utility_statement', row) };
}

/** query: year | period_from+period_to, the overrides and the method; correct=1 computes a correction; statement=NK-… reads a released version */
function preview(ref, query = {}) {
  only(query, [...INPUTS, 'statement']);
  const agreement = resolve('agreement', ref);
  if (query.statement) return fixedVersion(agreement, query.statement);
  const period = periodOf(query);
  const all = versions(agreement.id, period);
  const latest = all[0];
  const head = headOf(agreement, period, all);
  if (latest?.status === 'released' && !yes(query.correct)) return { ...head, ...frozen(latest), statement: present('utility_statement', latest) };
  const fresh = compute(agreement, period, query, latest);
  const draft = latest?.status === 'draft' ? latest : null;
  const corrected = draft ? all.find((v) => v.id === draft.corrects) : latest;
  return { ...head, released: false, ...fresh, statement: draft ? present('utility_statement', draft) : null, stale: !!draft && differs(fresh, draft),
    corrects: corrected?.number || null, corrected_result_cents: corrected?.result_cents ?? null };
}

const COLUMNS = ['paid_override_cents', 'heating_override_cents', 'heating_method', 'heating_override_co2_deducted', 'tenant_names', 'address', 'result_cents'];
const stored = (p, name) => (name === 'heating_override_co2_deducted' ? Number(p[name]) : p[name]);

function insertNumbered(table, prefix, row) {
  const keys = Object.keys(row);
  const id = Number(run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k])).lastInsertRowid);
  run(`UPDATE ${table} SET number = ? WHERE id = ?`, `${prefix}-${String(id).padStart(4, '0')}`, id);
  return id;
}

/** Saves (or recomputes) the draft of a period with its lines. A new version of a released one only with correct. */
function saveDraft(ref, input, actor) {
  only(input, [...INPUTS, 'version']);
  const { version, ...query } = input;
  return records.guarded(() => {
    const agreement = resolve('agreement', ref);
    const period = periodOf(query);
    const latest = versions(agreement.id, period)[0];
    if (latest?.status === 'released' && !yes(query.correct)) throw fail('Die Abrechnung ist freigegeben und bleibt unverändert; für eine Änderung eine Korrektur erstellen', 409);
    const draft = latest?.status === 'draft' ? latest : null;
    if (draft && Number(version) !== draft.version) throw fail('Der Entwurf wurde inzwischen geändert oder version fehlt. Bitte neu laden.', 409, { code: 'version' });
    const p = preview(ref, query);
    if (p.invalid.length) throw fail(p.invalid.join(' '));
    const at = nowIso(); const by = { updated_by: actor.email, updated_at: at };
    let id = draft?.id;
    if (draft) run(`UPDATE utility_statement SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`, ...COLUMNS.map((c) => stored(p, c)), actor.email, at, id);
    else {
      id = insertNumbered('utility_statement', 'NK', { agreement: agreement.id, period_from: period.from, period_to: period.to, status: 'draft', revision: (latest?.revision || 0) + 1,
        corrects: latest?.id ?? null, ...Object.fromEntries(COLUMNS.map((c) => [c, stored(p, c)])), created_by: actor.email, created_at: at, ...by });
    }
    events.add('utility_statement', id, actor, { kind: 'calculate', field: 'result_cents', next: p.result_cents });
    run('DELETE FROM utility_line WHERE utility_statement = ?', id);
    for (const l of p.lines) insertNumbered('utility_line', 'NL', { utility_statement: id, ...Object.fromEntries(SHOWN.map((k) => [k, l[k]])), created_by: actor.email, created_at: at, ...by });
    return preview(ref, { period_from: period.from, period_to: period.to });
  });
}

/** The draft becomes the fixed state, computed again in the same transaction. Nothing is sent. */
function release(ref, input, actor) {
  only(input, ['version', 'confirm_scheduled_prepayments']);
  return records.guarded(() => {
    const row = resolve('utility_statement', ref);
    if (row.status === 'released') throw fail('Die Abrechnung ist bereits freigegeben', 409);
    if (row.archived_at) throw fail('Die Abrechnung ist archiviert', 409);
    if (Number(input?.version) !== row.version) throw fail('Die Abrechnung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
    const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
    const period = { from: row.period_from, to: row.period_to };
    const fresh = compute(agreement, period, {}, row);
    if (agreement.archived_at || differs(fresh, row)) throw fail(STALE, 409, { code: 'stale' });
    if (fresh.blockers.length) throw fail(fresh.blockers.join(' '), 409, { code: 'blocked' });
    if (fresh.scheduled && !yes(input.confirm_scheduled_prepayments)) throw fail('Vorauszahlung nach Soll: bitte bestätigen, dass sie so abgerechnet werden soll', 409, { code: 'confirm' });
    run("UPDATE utility_statement SET status = 'released', updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?", actor.email, nowIso(), row.id);
    events.add('utility_statement', row.id, actor, { kind: 'change', field: 'status', old: 'draft', next: 'released' });
    return preview(agreement.number, { period_from: period.from, period_to: period.to });
  });
}

/** A storno is a version of its own without positions; what was released stays as it is. */
function cancel(ref, input, actor) {
  only(input, ['version', 'reason']);
  const reason = String(input?.reason ?? '').trim().slice(0, TEXT_MAX);
  return records.guarded(() => {
    const row = resolve('utility_statement', ref);
    if (row.status !== 'released' || row.archived_at) throw fail('Nur eine freigegebene Abrechnung lässt sich stornieren', 409);
    if (row.cancel_reason) throw fail('Diese Abrechnung ist schon storniert', 409);
    if (!reason) throw fail('Grund für das Storno fehlt');
    if (Number(input.version) !== row.version) throw fail('Die Abrechnung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
    const period = { from: row.period_from, to: row.period_to };
    const latest = versions(row.agreement, period)[0];
    if (latest.id !== row.id) throw fail(latest.status === 'draft' ? `Erst den Entwurf ${latest.number} verwerfen` : `Es gibt eine neuere Fassung: ${latest.number}`, 409);
    const at = nowIso();
    const id = insertNumbered('utility_statement', 'NK', { agreement: row.agreement, period_from: period.from, period_to: period.to, status: 'draft', revision: row.revision + 1, corrects: row.id,
      cancel_reason: reason, tenant_names: row.tenant_names, address: row.address, result_cents: 0, created_by: actor.email, created_at: at, updated_by: actor.email, updated_at: at });
    run("UPDATE utility_statement SET status = 'released', version = version + 1 WHERE id = ?", id);
    events.add('utility_statement', id, actor, { kind: 'change', field: 'cancel_reason', next: reason });
    const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
    return fixedVersion(agreement, one('SELECT number FROM utility_statement WHERE id = ?', id).number);
  });
}

module.exports = { preview, saveDraft, release, cancel };
