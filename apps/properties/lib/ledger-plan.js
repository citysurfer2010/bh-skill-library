'use strict';
/**
 * One monthly rate over several open claims: the claims are filled one after the other, so each month costs exactly the rate.
 * Every claim still gets its own instalment plan, checked like a single one; the caller books them in one transaction.
 */
const { fail } = require('./errors');
const { stateOf } = require('./ledger-state');
const cal = require('./ledger-calendar');
const f = require('./ledger-input');
const { itemOf, refOf } = require('./ledger-common');

/** → [{ item, parts: [{ due_on, amount_cents }] }] in the order of the claims' due dates. */
function split(a, input) {
  const each = f.cents(input.installment_cents, 'Ratenhöhe');
  const first = f.day(input.first_due_on, 'Erste Rate am');
  if (!first) throw fail('Erste Rate am: fehlt');
  const claims = stateOf(a).claims;
  const wanted = [...new Set(input.items.map(String))].map((number) => {
    const open = claims.filter((c) => c.ref === refOf(itemOf(a, number)) && c.open > 0);
    if (!open.length) throw fail(`${number} ist nicht offen`, 409);
    return { item: number, due: open[0].due, open: open.reduce((s, c) => s + c.open, 0) };
  }).sort((x, y) => x.due.localeCompare(y.due));
  if (!wanted.length) throw fail('Keine offene Forderung gewählt');
  if (Math.ceil(wanted.reduce((s, w) => s + w.open, 0) / each) > 120) throw fail('Höchstens 120 Raten');
  const dayOf = (n) => {
    const month = cal.nextMonth(cal.monthOf(first), n);
    const day = `${month}-${first.slice(8)}`;
    return day > cal.endOf(month) ? cal.endOf(month) : day;
  };
  let month = 0; let room = each;
  return wanted.map((w) => {
    const parts = [];
    for (let left = w.open; left > 0;) {
      const cents = Math.min(left, room);
      parts.push({ due_on: dayOf(month), amount_cents: cents });
      left -= cents; room -= cents;
      if (!room) { month += 1; room = each; }
    }
    return { item: w.item, parts };
  });
}

/** What is due on which day, all claims of the plan together. */
function perDay(plans) {
  const days = new Map();
  for (const part of plans.flatMap((p) => p.parts)) days.set(part.due_on, (days.get(part.due_on) || 0) + part.amount_cents);
  return [...days].sort(([x], [y]) => x.localeCompare(y)).map(([due_on, amount_cents]) => ({ due_on, amount_cents }));
}

module.exports = { split, perDay };
