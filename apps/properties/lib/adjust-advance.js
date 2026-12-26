'use strict';
/** What the latest released statement says about the advances of a tenancy. Reads only. */
const { all, one } = require('./db');
const { overlap } = require('./dates');
const { monthly } = require('./prorate');
const { advance } = require('./adjust-calc-advance');

const ADVANCES = { service_advance: 'utility_arrangement', heating_advance: 'heating_arrangement' };

/** The latest released statement that still stands, at most two years old. */
function statementOf(f) {
  const s = one(`SELECT s.* FROM utility_statement s WHERE s.agreement = ? AND s.status = 'released' AND s.archived_at IS NULL AND s.repairs_only = 0
    ORDER BY s.period_to DESC, s.revision DESC, s.id DESC`, f.a.id);
  return s && !s.cancel_reason && s.period_to >= `${Number(f.today.slice(0, 4)) - 2}${f.today.slice(4)}` ? s : null;
}

/** The allocable costs of one side of a statement, whatever it says about the payments → cents, null when it names none. */
function costsOf(s, kind) {
  const kinds = kind === 'heating_advance' ? ['heating', 'co2'] : ['cost', 'tax'];
  const lines = all('SELECT kind, amount_cents FROM utility_line WHERE utility_statement = ?', s.id).filter((l) => kinds.includes(l.kind));
  return lines.some((l) => l.kind !== 'co2') ? lines.reduce((sum, l) => sum + l.amount_cents, 0) : null;
}

/** Already adjusted from this very statement: by an adjustment made here, or by hand after its release. */
function adjusted(f, s, kind) {
  const here = all("SELECT calc FROM adjust WHERE agreement = ? AND type = 'advance' AND term_number IS NOT NULL", f.a.id).some((r) => JSON.parse(r.calc).statement === s.number);
  if (here) return true;
  const released = one("SELECT at FROM events WHERE object = 'utility_statement' AND record = ? AND field = 'status' AND new_value = 'released' ORDER BY id DESC", s.id)?.at || s.created_at;
  return f.terms.some((t) => t.kind === kind && t.reason === 'after_statement' && t.created_at > released && !one("SELECT 1 FROM adjust WHERE instr(term_number, ?) > 0", t.number));
}

/** blockers: the reasons from the tenancy → calculation for both advances, null when there is nothing to adjust from */
function advanceOf(f, blockers, coming) {
  const s = statementOf(f);
  if (!s) return null;
  const sides = Object.entries(ADVANCES).filter(([, field]) => f.a[field] === 'prepayment').map(([kind]) => {
    const current = f.terms.filter((t) => t.kind === kind && t.valid_from <= f.today && (!t.valid_to || t.valid_to >= f.today)).at(-1);
    return current && !adjusted(f, s, kind) && { kind, unit: current.unit, current_cents: current.amount_cents, cost_cents: costsOf(s, kind) };
  }).filter(Boolean);
  if (!sides.length) return null;
  const span = overlap({ from: s.period_from, to: s.period_to }, { from: f.a.start_on, to: f.a.end_on });
  // a started month counts as a whole one: the lower amount for the tenant
  const months = span ? Math.min(12, Math.ceil(monthly(0, span).months)) : 12;
  const out = advance({ today: f.today, sides, months, statement: s.number, period_to: s.period_to, blockers: [...blockers, ...sides.flatMap((x) => coming(f, x.kind, x.unit))] });
  return { ...out, term_kind: 'advances', unit: null, basis_key: `advance:${s.number}`, statement: s.number };
}

module.exports = { ADVANCES, advanceOf };
