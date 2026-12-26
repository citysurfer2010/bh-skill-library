'use strict';
/**
 * How credits and payments settle claims (§§ 366, 367 BGB). Pure and computed on every read, never stored: a recomputed claim takes
 * over the money of the one it replaces, what no longer fits is free again.
 *
 * THE ORDER, in one place:
 *   1. Mietminderung  → the claims of its own month (cold rent first), then the oldest
 *   2. Korrektur      → the claim it corrects, then its own month, then the oldest
 *   3. Gutschrift     → the claim it names, then the oldest
 *   4. Zahlung        → what the payer named (month, purpose, item), else the exact amount of exactly one open month or item,
 *                       else the oldest due claim; within one month advances before cold rent (BGH VIII ZR 84/17)
 *                       The exact amount counts only among claims existing on the day of the payment; only when nothing else is open,
 *                       the next month is looked at, so a new Sollstellung does not move an earlier payment. Costs such as dunning fees
 *                       are settled after the rent, not before it as § 367 Abs. 1 BGB would have it (in the tenant's favour).
 *   5. Auszahlung     → takes back money that is not applied; what is not covered is open
 * On one day: claims first, then 1 to 5. What is left stays as credit and goes to the next claim.
 */
const { addDays } = require('./dates');
const { nextMonth } = require('./ledger-calendar');

const RULES = { reduction: ['own_month', 'oldest'], correction: ['reference', 'own_month', 'oldest'], credit: ['reference', 'oldest'], payment: ['designated', 'exact', 'oldest'] };
const SEQUENCE = ['claim', 'reduction', 'correction', 'credit', 'payment', 'payout'];
const RANK = { opening: -1, service_advance: 0, heating_advance: 0, flat_fee: 0, cold_rent: 1, parking: 2, other: 3, payout: 5 };
const rankOf = (kind) => RANK[kind] ?? 4;
const MONTHLY = ['cold_rent', 'service_advance', 'heating_advance', 'parking', 'flat_fee', 'other'];
/** A payment may name or match a claim this many days before the claim is booked. */
const AHEAD = 35;

const byAge = (a, b) => a.due.localeCompare(b.due) || rankOf(a.kind) - rankOf(b.kind) || a.order - b.order;

const names = (claim, wish) => (wish.ref ? claim.ref === wish.ref : (!wish.month || (claim.month === wish.month && MONTHLY.includes(claim.kind)))
  && (!wish.kind || claim.kind === wish.kind) && (!wish.year || claim.year === wish.year) && !!(wish.month || wish.kind));

/** Exactly one open month (all its rent positions) or one other item comes to the amount. */
function exact(claims, cents) {
  const groups = new Map();
  for (const c of claims) {
    const key = MONTHLY.includes(c.kind) ? `month:${c.month}` : `item:${c.order}`;
    groups.set(key, [...(groups.get(key) || []), c]);
  }
  // instalments are left to "oldest first": an amount that happens to fit a later rate must not skip the earlier one
  const hits = [...groups.values()].filter((g) => !g.some((c) => c.instalment) && g.reduce((s, c) => s + c.open, 0) === cents);
  return hits.length === 1 ? hits[0] : [];
}

/** claims: [{ ref, date, due, month, kind, year, cents, no_auto }]; money: [{ type, ref, date, cents, parent, month, wish }] */
function allocate(claims, money) {
  const book = claims.map((c, order) => ({ ...c, order, open: c.cents, arrived: false }));
  const pool = []; const made = [];
  const open = () => book.filter((c) => c.open > 0);
  const apply = (entry, list) => {
    for (const claim of list) {
      const cents = Math.min(entry.rest, claim.open);
      if (cents <= 0) continue;
      entry.rest -= cents; claim.open -= cents;
      made.push({ from: entry.ref, type: entry.type, ref: claim.ref, order: claim.order, month: claim.month, kind: claim.kind, cents });
    }
  };
  const settle = (entry, today) => {
    const visible = () => open().filter((c) => c.arrived || c.date <= addDays(today, AHEAD));
    const auto = (c) => !c.no_auto;
    const steps = {
      reference: () => entry.parent && open().filter((c) => c.ref === entry.parent).sort(byAge),
      own_month: () => open().filter((c) => c.month === entry.month && MONTHLY.includes(c.kind) && auto(c))
        .sort((a, b) => (b.kind === 'cold_rent') - (a.kind === 'cold_rent') || rankOf(b.kind) - rankOf(a.kind)),
      designated: () => entry.wish && visible().filter((c) => names(c, entry.wish)).sort(byAge),
      exact: () => {
        const due = open().filter((c) => c.arrived && auto(c));
        const next = nextMonth(today.slice(0, 7));
        return exact(due.length ? due : visible().filter((c) => auto(c) && c.date.slice(0, 7) <= next), entry.rest).sort(byAge);
      },
      oldest: () => open().filter((c) => c.arrived && auto(c)).sort(byAge),
    };
    for (const step of RULES[entry.type]) if (entry.rest > 0) apply(entry, steps[step]() || []);
  };
  const events = [...book.map((c) => ({ date: c.date, seq: 0, claim: c })), ...money.map((m, i) => ({ date: m.date, seq: SEQUENCE.indexOf(m.type), money: m, i }))]
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq || (a.i ?? 0) - (b.i ?? 0));
  for (let i = 0; i < events.length; i += 1) {
    const e = events[i];
    if (e.claim) {
      e.claim.arrived = true;
      // all claims of the day first, then the waiting money
      if (!(events[i + 1]?.claim && events[i + 1].date === e.date)) for (const entry of pool) settle(entry, e.date);
    } else if (e.money.type === 'payout') {
      let need = e.money.cents;
      for (const entry of [...pool].reverse()) { const cents = Math.min(need, entry.rest); entry.rest -= cents; need -= cents; }
      if (need > 0) {
        book.push({ ref: e.money.ref, date: e.date, due: e.date, month: e.date.slice(0, 7), kind: 'payout', cents: need, open: need, order: book.length, arrived: true });
        for (const entry of pool) settle(entry, e.date);
      }
    } else {
      const entry = { ...e.money, rest: e.money.cents };
      settle(entry, e.date);
      pool.push(entry);
    }
  }
  return { claims: book, allocations: made, unapplied: pool.reduce((s, p) => s + p.rest, 0), pool: pool.filter((p) => p.rest > 0) };
}

module.exports = { allocate, RULES, SEQUENCE, MONTHLY, rankOf };
