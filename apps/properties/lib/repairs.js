'use strict';
/**
 * Small repairs the landlord may charge to the tenant. The costs live in BH Vorgänge; here they are checked against the clause of
 * the agreement, a person accepts or rejects each one, and only the decision is stored (repair_decision). The app never locks because
 * of the clause; it locks only where charging would be wrong: no invoice, not shown to be paid by us, outside the tenancy, already
 * billed, already reimbursed.
 */
const { all, one, run, nowIso } = require('./db');
const { fetchCosts } = require('./repair-costs');
const { resolve, only } = require('./values');
const { overlap } = require('./dates');
const { euro, date } = require('./format');
const events = require('./events');
const { guarded } = require('./records');
const { clauseText, yearWindow, yearLimit, locks, rate, inside, RATINGS } = require('./repair-rules');
const { cancelled } = require('./model/schema-sql');
const { TEXT_MAX } = require('./model/fields');
const { fail } = require('./errors');

/** Released repair lines that count: of the latest released version of their period, not cancelled. */
const BILLED = `SELECT l.cost_ref, l.amount_cents, s.number, s.agreement, s.period_from, s.period_to, s.repairs_only, d.done_on FROM utility_line l
  JOIN utility_statement s ON s.id = l.utility_statement JOIN repair_decision d ON d.agreement = s.agreement AND d.cost_ref = l.cost_ref
  WHERE l.kind = 'repair' AND s.status = 'released' AND s.archived_at IS NULL AND NOT ${cancelled('s')} AND NOT EXISTS (SELECT 1 FROM utility_statement n WHERE n.agreement = s.agreement
    AND n.period_from = s.period_from AND n.period_to = s.period_to AND n.repairs_only = s.repairs_only AND n.archived_at IS NULL AND n.status = 'released' AND n.revision > s.revision)`;
const billedRows = () => all(BILLED);
const sameSeries = (row, a, period, repairsOnly) => row.agreement === a.id && row.period_from === period.from && row.period_to === period.to && !!row.repairs_only === !!repairsOnly;

const decisionsOf = (a) => all('SELECT * FROM repair_decision WHERE agreement = ? AND archived_at IS NULL ORDER BY done_on, id', a.id);
const tenancyOf = (a, period) => overlap(period, { from: a.start_on, to: a.end_on });

/** What the same tenants paid for repairs in earlier years → [{ year, amount_cents }] */
function earlierPaid(a, year) {
  const theirs = new Set(all(`SELECT DISTINCT o.agreement FROM agreement_party p JOIN agreement_party o ON o.contact_ref = p.contact_ref WHERE p.agreement = ? AND p.archived_at IS NULL AND o.archived_at IS NULL`, a.id).map((r) => r.agreement));
  const byYear = new Map();
  for (const row of billedRows()) {
    const y = Number(row.done_on?.slice(0, 4));
    if (theirs.has(row.agreement) && y && y < year) byYear.set(y, (byYear.get(y) || 0) + row.amount_cents);
  }
  return [...byYear].sort((x, y) => x[0] - y[0]).map(([y, amount_cents]) => ({ year: y, amount_cents }));
}

const shownDecision = (d) => ({ number: d.number, decision: d.decision, reason: d.reason, rating: d.rating, hint: d.hint, amount_cents: d.amount_cents, by: d.updated_by, at: d.updated_at });

/** Every cost of the period with its check, rating and decision. */
function assess(a, period, costs) {
  const decisions = new Map(decisionsOf(a).map((d) => [d.cost_ref, d]));
  const billed = new Map(billedRows().map((r) => [r.cost_ref, r]));
  const reimbursed = new Map();
  for (const i of costs.items.filter((x) => x.amount_cents < 0)) reimbursed.set(i.case, (reimbursed.get(i.case) || 0) - i.amount_cents);
  const items = costs.items.filter((x) => x.amount_cents > 0).map((i) => ({ ...i, day: i.done_on || i.invoice_date || null })).sort((x, y) => String(x.day).localeCompare(String(y.day)) || String(x.id).localeCompare(String(y.id)));
  const used = new Map();
  const counted = (window) => {
    if (!used.has(window.from)) {
      used.set(window.from, [...billed.values()].filter((r) => r.agreement === a.id && inside(r.done_on, window)).reduce((s, r) => s + r.amount_cents, 0)
        + [...decisions.values()].filter((d) => d.decision === 'accepted' && !billed.has(d.cost_ref) && inside(d.done_on, window)).reduce((s, d) => s + d.amount_cents, 0));
    }
    return used.get(window.from);
  };
  return items.map((i) => {
    const ref = String(i.id);
    const back = Math.min(i.amount_cents, reimbursed.get(i.case) || 0);
    if (back) reimbursed.set(i.case, reimbursed.get(i.case) - back);
    const amount = i.amount_cents - back;
    const decision = decisions.get(ref) || null;
    const done = billed.get(ref);
    const locked = locks(a, i, i.day, amount, done?.number);
    const window = i.day && yearWindow(a, i.day);
    const limit = window ? yearLimit(a, window) : { cents: null, way: '' };
    let before = window ? counted(window) : 0;
    const counts = decision?.decision === 'accepted' && !done;
    if (counts) before -= decision.amount_cents;
    let { rating, hint } = rate(a, i, amount, before, limit);
    // open proposals use up the year in the order of their dates
    if (window && !decision && !done && !locked.length && rating !== 'not_proposed') used.set(window.from, before + amount);
    const same = items.filter((o) => o.day === i.day && (o.supplier_ref || o.supplier_label) === (i.supplier_ref || i.supplier_label) && o.trade === i.trade && o.unit.id === i.unit.id);
    if (same.length > 1 && (i.supplier_ref || i.supplier_label) && a.minor_repair_cents && same.reduce((s, o) => s + o.amount_cents, 0) > a.minor_repair_cents) {
      hint += ` ${same.length} Rechnungen desselben Anbieters am selben Tag: möglicherweise eine aufgeteilte Rechnung.`;
    }
    if (back) hint += ` ${euro(back)} sind schon erstattet, vorgeschlagen ist der Rest.`;
    return { cost_ref: ref, case_ref: i.case || null, unit: i.unit.number, unit_no: i.unit.unit_no, description: i.description || '', done_on: i.day, amount_cents: amount, invoice_cents: i.amount_cents,
      supplier_label: i.supplier_label || i.supplier_ref || '', document_ref: i.document_ref || null, rating, rating_label: RATINGS[rating], hint, limit_way: limit.way, locked, billed: done?.number || null,
      decision: decision && shownDecision(decision) };
  });
}

const open = (p) => !p.decision && !p.billed && !p.locked.length && p.rating !== 'not_proposed';

const GONE = 'Die Kostenzeile gibt es in BH Vorgänge nicht mehr';

/** The repair block of a preview. */
function overview(a, period, costs) {
  if (costs.status !== 'ok') return { status: costs.status, message: `Reparaturen konnten nicht geprüft werden: ${costs.message}`, items: [], open: null, earlier_paid: [] };
  const found = assess(a, period, costs);
  // an accepted cost that is no longer there stays in sight until somebody rejects it
  const refs = new Set(found.map((p) => p.cost_ref));
  const gone = decisionsOf(a).filter((d) => d.decision === 'accepted' && !refs.has(d.cost_ref) && inside(d.done_on, period) && !billedRows().some((r) => r.cost_ref === d.cost_ref))
    .map((d) => ({ cost_ref: d.cost_ref, case_ref: d.case_ref, gone: true, description: d.description || '', done_on: d.done_on, amount_cents: d.amount_cents, rating: d.rating, rating_label: RATINGS[d.rating], hint: GONE,
      locked: [GONE], billed: null, decision: shownDecision(d) }));
  const items = [...found.filter((p) => !p.done_on || inside(p.done_on, period)), ...gone];
  return { status: 'ok', message: '', items, open: items.filter(open).length, earlier_paid: earlierPaid(a, Number(period.from.slice(0, 4))) };
}

/** Warnings and locks of the repair section for a statement that is being computed. */
function notes(a, period, costs, result) {
  const view = overview(a, period, costs);
  if (view.status !== 'ok') { result.warnings.push(view.message); return; }
  if (view.open) result.warnings.push(`${view.open} Reparaturvorschläge sind noch nicht entschieden.`);
  const used = new Set(result.lines.filter((l) => l.kind === 'repair').map((l) => l.cost_ref));
  for (const p of view.items.filter((x) => used.has(x.cost_ref))) {
    const taken = p.decision.amount_cents;
    const why = p.locked.length ? `${p.locked.join(', ')}.` : p.amount_cents !== taken ? `Der Betrag hat sich seit der Übernahme geändert (${euro(taken)}, jetzt ${euro(p.amount_cents)}).` : null;
    if (why) result.blockers.push(`Reparatur vom ${date(p.done_on)}: ${why} Bitte neu entscheiden.`);
  }
}

/** The accepted, not yet billed repairs of a period as statement lines; the internal hint never is part of them. */
function lines(a, period, repairsOnly) {
  const span = tenancyOf(a, period);
  const billed = new Set(billedRows().filter((r) => !sameSeries(r, a, period, repairsOnly)).map((r) => r.cost_ref));
  return decisionsOf(a).filter((d) => d.decision === 'accepted' && inside(d.done_on, span) && !billed.has(d.cost_ref)).map((d) => {
    return { kind: 'repair', label: `Reparatur vom ${date(d.done_on)}${d.description ? `: ${d.description}` : ''}`, base_cents: d.amount_cents, numerator: null, denominator: null, amount_cents: d.amount_cents,
      // the tenant reads this: what the clause or the year limit says about it stays inside (repair_decision)
      way: `Rechnung ${euro(d.amount_cents)}`, cost_ref: d.cost_ref, document_ref: d.document_ref };
  });
}

/** Has a released statement (not of repairs alone) of this agreement covered the day? */
const settledDay = (a, day) => !!one(`SELECT 1 FROM utility_statement s WHERE agreement = ? AND repairs_only = 0 AND status = 'released' AND archived_at IS NULL AND period_from <= ? AND period_to >= ? AND NOT ${cancelled('s')}`, a.id, day, day);

/** input: { year | period_from+period_to, items: [{ cost_ref, decision: accepted|rejected, reason }] }; reversible until released. */
function decide(ref, input, actor, period, costs) {
  only(input, ['year', 'period_from', 'period_to', 'items']);
  if (!Array.isArray(input.items) || !input.items.length) throw fail('items: Liste mit cost_ref und decision');
  if (costs.status !== 'ok') throw fail(`Reparaturen konnten nicht geprüft werden: ${costs.message}`, 502);
  return guarded(() => {
    const a = resolve('agreement', ref);
    const found = new Map(assess(a, period, costs).map((p) => [p.cost_ref, p]));
    for (const item of input.items) {
      only(item, ['cost_ref', 'decision', 'reason']);
      const p = found.get(String(item.cost_ref));
      const old = !p && item.decision === 'rejected' && decisionsOf(a).find((d) => d.cost_ref === String(item.cost_ref) && d.decision === 'accepted');
      if (old) {
        if (old.done_on && settledDay(a, old.done_on)) throw fail('Die Abrechnung dazu ist freigegeben, die Entscheidung bleibt', 409);
        const kept = Object.fromEntries(['rating', 'hint', 'clause_note', 'description', 'done_on', 'amount_cents', 'document_ref', 'case_ref'].map((n) => [n, old[n]]));
        store(a, { id: old.unit }, old.cost_ref, { ...kept, decision: 'rejected', reason: String(item.reason ?? '').trim().slice(0, TEXT_MAX) || null }, actor);
        continue;
      }
      if (!p) throw fail(`Reparatur ${item.cost_ref} gibt es in diesem Zeitraum nicht`, 404);
      if (!['accepted', 'rejected'].includes(item.decision)) throw fail('decision ist accepted oder rejected');
      const what = `Reparatur vom ${date(p.done_on) || p.cost_ref}`;
      if (p.billed) throw fail(`${what}: schon abgerechnet (${p.billed})`, 409);
      if (item.decision === 'accepted' && p.locked.length) throw fail(`${what}: ${p.locked.join(', ')}`, 409);
      if (p.decision && p.done_on && settledDay(a, p.done_on)) throw fail(`${what}: Die Abrechnung dazu ist freigegeben, die Entscheidung bleibt`, 409);
      const values = { decision: item.decision, reason: String(item.reason ?? '').trim().slice(0, TEXT_MAX) || null, rating: p.rating, hint: p.hint.slice(0, TEXT_MAX), clause_note: [clauseText(a), p.limit_way].filter(Boolean).join('; ').slice(0, TEXT_MAX), description: p.description.slice(0, TEXT_MAX),
        done_on: p.done_on, amount_cents: p.amount_cents, document_ref: p.document_ref, case_ref: p.case_ref };
      store(a, resolve('unit', p.unit), p.cost_ref, values, actor);
    }
    return overview(a, period, costs);
  });
}

function store(a, unit, costRef, values, actor) {
  const at = nowIso();
  const row = one('SELECT * FROM repair_decision WHERE agreement = ? AND cost_ref = ?', a.id, costRef);
  const all_ = { ...values, unit: unit.id, updated_by: actor.email, updated_at: at };
  const keys = Object.keys(all_);
  let id = row?.id;
  if (row) run(`UPDATE repair_decision SET ${keys.map((k) => `"${k}" = ?`).join(', ')}, version = version + 1 WHERE id = ?`, ...keys.map((k) => all_[k]), id);
  else {
    const full = { agreement: a.id, cost_ref: costRef, ...all_, created_by: actor.email, created_at: at };
    const names = Object.keys(full);
    id = Number(run(`INSERT INTO repair_decision (${names.map((k) => `"${k}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...names.map((k) => full[k])).lastInsertRowid);
    run('UPDATE repair_decision SET number = ? WHERE id = ?', `RD-${String(id).padStart(4, '0')}`, id);
  }
  events.add('repair_decision', id, actor, { kind: 'change', field: 'decision', old: row?.decision, next: values.decision });
}

/** The list „Reparaturen“: every running or recent tenancy with its costs of a year. */
async function listRows(year, user) {
  const period = { from: `${year}-01-01`, to: `${year}-12-31` };
  const rows = []; const failed = [];
  for (const a of all('SELECT * FROM agreement WHERE archived_at IS NULL AND coalesce(draft, 0) = 0 AND start_on <= ? AND (end_on IS NULL OR end_on >= ?) ORDER BY id', period.to, period.from)) {
    const costs = await fetchCosts(a, period, user);
    if (costs.status !== 'ok') { failed.push({ agreement: a.number, message: costs.message }); continue; }
    rows.push(...assess(a, period, costs).filter((p) => !p.done_on || inside(p.done_on, tenancyOf(a, period))).map((p) => ({ number: `${a.number}/${p.cost_ref}`, agreement: a.number, ...p })));
  }
  return { rows, failed };
}

module.exports = { fetchCosts, assess, overview, notes, lines, decide, listRows, clauseText, yearLimit, RATINGS };
