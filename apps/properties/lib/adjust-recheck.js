'use strict';
/** An open proposal follows the data: updated, or discarded once it would come out differently or not at all. */
const { all, one } = require('./db');
const guarded = require('./refusals');
const { today } = require('./dates');
const facts = require('./adjust-facts');
const store = require('./adjust-store');

const SYSTEM = { email: 'system', via: 'run' };

/** A proposal of the run follows the data: updated, or discarded once its grounds are gone. */
function refresh(row, calc, out) {
  if (!calc?.possible) {
    store.move(row, 'discarded', SYSTEM, { discard_reason: `Voraussetzungen entfallen: ${calc?.blockers.join(' ') || 'keine Grundlage'}`, basis_key: null });
    out.discarded += 1;
  } else if (calc.new_cents !== row.new_cents || calc.old_cents !== row.old_cents || (calc.positions && JSON.stringify(calc.positions) !== row.positions)) {
    const kept = JSON.parse(row.calc);
    store.update(row, { old_cents: calc.old_cents, new_cents: calc.new_cents, effective_on: calc.effective_on, basis_key: calc.basis_key, positions: calc.positions ? JSON.stringify(calc.positions) : null, calc: JSON.stringify({ ...kept, lines: calc.lines, notes: calc.notes, base: calc.base || null, index: calc.index || null }) }, SYSTEM);
  } else if (calc.effective_on !== row.effective_on) store.update(row, { effective_on: calc.effective_on, calc: JSON.stringify({ ...JSON.parse(row.calc), lines: calc.lines }) }, SYSTEM);
}

/**
 * Every proposed advance adjustment, of the run or of a person (its amounts always follow the costs): computed again at the daily
 * run and whenever one is looked at.
 */
function recheck(out = { discarded: 0, failed: [] }) {
  for (const row of all("SELECT * FROM adjust WHERE status = 'proposed' AND type = 'advance'")) {
    try {
      guarded(() => {
        const f = facts.factsOf(one('SELECT * FROM agreement WHERE id = ?', row.agreement), today());
        refresh(store.rowOf(row.id), facts.calculate(f, 'advance'), out);
      });
    } catch (e) { out.failed.push({ adjustment: row.number, message: e.message }); }
  }
}

module.exports = { refresh, recheck };
