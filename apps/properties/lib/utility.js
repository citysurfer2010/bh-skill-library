'use strict';
/**
 * Service charge settlement of one agreement and period: preview, draft and release. A released version never changes;
 * a correction is a new version that points at it. Release computes again and takes only what the draft shows.
 * Repair costs the landlord accepted (lib/repairs.js) are a section of their own after the result, never part of it.
 */
const { one, run, nowIso } = require('./db');
const { resolve, only, yes, validDay } = require('./values');
const { present } = require('./present');
const records = require('./records');
const events = require('./events');
const { compute, frozen, differs } = require('./utility-compute');
const { versions, LINE } = require('./utility-data');
const { addDays, addMonths } = require('./dates');
const repairsOf = require('./repairs');
const { TEXT_MAX } = require('./model/fields');
const { fail } = require('./errors');

const STALE = 'Entwurf veraltet, bitte neu speichern';
const INPUTS = ['year', 'period_from', 'period_to', 'paid_override_cents', 'heating_override_cents', 'hot_water_override_cents', 'cold_water_override_cents', 'heating_method', 'heating_source', 'heating_override_co2_deducted', 'repairs_only', 'correct'];

function periodOf(q) {
  let from = q.period_from; let to = q.period_to;
  if (!from && !to && /^(19|20|21)\d{2}$/.test(String(q.year ?? ''))) { from = `${q.year}-01-01`; to = `${q.year}-12-31`; }
  if (!from || !to) throw fail('Bitte ein Jahr (year) oder period_from und period_to angeben (Zeitraum)');
  if (!validDay(String(from)) || !validDay(String(to))) throw fail('Zeitraum: Datum als JJJJ-MM-TT, das es gibt');
  if (to < from) throw fail('Der Zeitraum endet vor seinem Beginn');
  if (to > addDays(addMonths(from, 12), -1)) throw fail('Ein Abrechnungszeitraum hat höchstens 12 Monate');
  return { from, to };
}

const headOf = (agreement, period, list) => ({ agreement: agreement.number, period_from: period.from, period_to: period.to,
  versions: list.map((v) => ({ number: v.number, revision: v.revision, status: v.status, result_cents: v.result_cents, cancelled: !!v.cancel_reason })) });

/** One released version by its number, as it was fixed. */
function fixedVersion(agreement, number) {
  const row = resolve('utility_statement', number);
  if (row.agreement !== agreement.id || row.archived_at || row.status !== 'released') throw fail('Diese freigegebene Fassung gibt es bei diesem Mietverhältnis nicht', 404);
  const period = { from: row.period_from, to: row.period_to };
  return { ...headOf(agreement, period, versions(agreement.id, period, row.repairs_only)), ...frozen(row), statement: present('utility_statement', row) };
}

/**
 * query: year | period_from+period_to, the overrides and the method; repairs_only=1 settles repair costs alone; correct=1 computes a
 * correction; statement=NK-… reads a released version. repairs: what BH Vorgänge answered (lib/repairs.js), null: not asked.
 */
function preview(ref, query = {}, repairs = null) {
  only(query, [...INPUTS, 'statement']);
  const agreement = resolve('agreement', ref);
  if (query.statement) return fixedVersion(agreement, query.statement);
  const period = periodOf(query);
  const repairsOnly = yes(query.repairs_only);
  const all = versions(agreement.id, period, repairsOnly);
  const latest = all[0];
  const head = { ...headOf(agreement, period, all), repairs: repairs ? repairsOf.overview(agreement, period, repairs) : null };
  if (latest?.status === 'released' && !yes(query.correct)) return { ...head, ...frozen(latest), statement: present('utility_statement', latest) };
  const fresh = compute(agreement, period, { ...query, repairs_only: repairsOnly }, latest, repairs);
  const draft = latest?.status === 'draft' ? latest : null;
  const corrected = draft ? all.find((v) => v.id === draft.corrects) : latest;
  return { ...head, released: false, ...fresh, statement: draft ? present('utility_statement', draft) : null, stale: !!draft && differs(fresh, draft),
    corrects: corrected?.number || null, corrected_result_cents: corrected?.result_cents ?? null };
}

const COLUMNS = ['paid_override_cents', 'heating_override_cents', 'hot_water_override_cents', 'cold_water_override_cents', 'heating_method', 'heating_source', 'heating_override_co2_deducted', 'repairs_only', 'tenant_names', 'address', 'result_cents'];
const stored = (p, name) => (['heating_override_co2_deducted', 'repairs_only'].includes(name) ? Number(p[name]) : p[name]);

function insertNumbered(table, prefix, row) {
  const keys = Object.keys(row);
  const id = Number(run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k])).lastInsertRowid);
  run(`UPDATE ${table} SET number = ? WHERE id = ?`, `${prefix}-${String(id).padStart(4, '0')}`, id);
  return id;
}

/** Saves (or recomputes) the draft of a period with its lines. A new version of a released one only with correct. */
function saveDraft(ref, input, actor, repairs = null) {
  only(input, [...INPUTS, 'version']);
  const { version, ...query } = input;
  return records.guarded(() => {
    const agreement = resolve('agreement', ref);
    const period = periodOf(query);
    const latest = versions(agreement.id, period, yes(query.repairs_only))[0];
    if (latest?.status === 'released' && !yes(query.correct)) throw fail('Die Abrechnung ist freigegeben und bleibt unverändert; für eine Änderung eine Korrektur erstellen', 409);
    const draft = latest?.status === 'draft' ? latest : null;
    if (draft && Number(version) !== draft.version) throw fail('Der Entwurf wurde inzwischen geändert oder version fehlt. Bitte neu laden.', 409, { code: 'version' });
    const p = preview(ref, query, repairs);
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
    for (const l of p.lines) insertNumbered('utility_line', 'NL', { utility_statement: id, ...Object.fromEntries(LINE.map((k) => [k, l[k] ?? null])), created_by: actor.email, created_at: at, ...by });
    return preview(ref, { period_from: period.from, period_to: period.to, repairs_only: p.repairs_only }, repairs);
  });
}

/** The draft becomes the fixed state, computed again in the same transaction. Nothing is sent. */
function release(ref, input, actor, repairs = null) {
  only(input, ['version', 'confirm_scheduled_prepayments', 'confirm_co2_checked', 'confirm_missing_costs', 'missing_costs_reason']);
  return records.guarded(() => {
    const row = resolve('utility_statement', ref);
    if (row.status === 'released') throw fail('Die Abrechnung ist bereits freigegeben', 409);
    if (row.archived_at) throw fail('Die Abrechnung ist archiviert', 409);
    if (Number(input?.version) !== row.version) throw fail('Die Abrechnung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
    const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
    const period = { from: row.period_from, to: row.period_to };
    const fresh = compute(agreement, period, {}, row, repairs);
    if (agreement.archived_at || differs(fresh, row)) throw fail(STALE, 409, { code: 'stale' });
    const hard = fresh.blockers.filter((b) => !fresh.missing_costs.includes(b));
    if (hard.length) throw fail(fresh.blockers.join(' '), 409, { code: 'blocked' });
    const reason = fresh.missing_costs.length ? String(input.missing_costs_reason ?? '').trim().slice(0, TEXT_MAX) : '';
    if (fresh.missing_costs.length && !(yes(input.confirm_missing_costs) && reason)) {
      throw fail(`${fresh.missing_costs.join(' ')} Zum Freigeben trotzdem: bestätigen und den Grund angeben.`, 409, { code: 'confirm_missing_costs' });
    }
    if (fresh.scheduled && !yes(input.confirm_scheduled_prepayments)) throw fail('Vorauszahlung nach Soll: bitte bestätigen, dass sie so abgerechnet werden soll', 409, { code: 'confirm' });
    // an empty CO2 share must not count as zero without anybody having looked
    if (fresh.needs_co2_check && !yes(input.confirm_co2_checked)) throw fail('Bitte bestätigen, dass der CO2-Anteil des Vermieters geprüft ist', 409, { code: 'confirm_co2' });
    run("UPDATE utility_statement SET status = 'released', co2_checked = ?, missing_costs_reason = ?, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?", fresh.needs_co2_check ? 1 : null, reason || null, actor.email, nowIso(), row.id);
    events.add('utility_statement', row.id, actor, { kind: 'change', field: 'status', old: 'draft', next: 'released' });
    if (reason) events.add('utility_statement', row.id, actor, { kind: 'change', field: 'missing_costs_reason', next: reason });
    return preview(agreement.number, { period_from: period.from, period_to: period.to, repairs_only: !!row.repairs_only }, repairs);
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
    const latest = versions(row.agreement, period, row.repairs_only)[0];
    if (latest.id !== row.id) throw fail(latest.status === 'draft' ? `Erst den Entwurf ${latest.number} verwerfen` : `Es gibt eine neuere Fassung: ${latest.number}`, 409);
    const at = nowIso();
    const id = insertNumbered('utility_statement', 'NK', { agreement: row.agreement, period_from: period.from, period_to: period.to, status: 'draft', revision: row.revision + 1, corrects: row.id,
      repairs_only: row.repairs_only, cancel_reason: reason, tenant_names: row.tenant_names, address: row.address, result_cents: 0, created_by: actor.email, created_at: at, updated_by: actor.email, updated_at: at });
    run("UPDATE utility_statement SET status = 'released', version = version + 1 WHERE id = ?", id);
    events.add('utility_statement', id, actor, { kind: 'change', field: 'cancel_reason', next: reason });
    const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
    return fixedVersion(agreement, one('SELECT number FROM utility_statement WHERE id = ?', id).number);
  });
}

module.exports = { preview, saveDraft, release, cancel, periodOf };
