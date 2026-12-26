'use strict';
/** The history of one position, read from its `term` rows. Pure. Increases after §§ 559 to 560 BGB do not count for waiting periods. */
const sorted = (terms) => [...terms].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
const rentOn = (terms, day) => terms.find((t) => t.valid_from <= day && (!t.valid_to || t.valid_to >= day)) || null;

/** Every change of the amount → { from, delta, reason, amount_cents } */
function changes(terms) {
  const list = sorted(terms);
  return list.slice(1).map((t, i) => ({ from: t.valid_from, delta: t.amount_cents - list[i].amount_cents, reason: t.reason, amount_cents: t.amount_cents })).filter((c) => c.delta);
}

/** The first day of the rent that counts for the waiting periods: the last change, else the first position. */
const lastChange = (terms, until = '9999-12-31') => changes(terms).filter((c) => c.reason !== 'modernization' && c.from <= until).at(-1)?.from || sorted(terms)[0]?.valid_from || null;

/** Sum of the modernisation increases after `from` up to `to`. */
const modernised = (terms, from, to) => changes(terms).filter((c) => c.reason === 'modernization' && c.from > from && c.from <= to).reduce((s, c) => s + c.delta, 0);

module.exports = { rentOn, changes, lastChange, modernised };
