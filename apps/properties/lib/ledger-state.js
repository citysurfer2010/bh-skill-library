'use strict';
/** One account as it stands: the live items, the assigned payments and how they settle each other. */
const { all, memo } = require('./db');
const { today } = require('./dates');
const { allocate } = require('./ledger-allocate');
const { wishOf } = require('./ledger-text');
const { countedItems, refOf, numberOf, countsFrom } = require('./ledger-common');

const sharesOf = (a) => all(`SELECT s.*, p.booked_on, p.amount_cents AS payment_cents, p.text AS payment_text, p.counterparty, p.method, p.source AS payment_source FROM ledger_share s
  JOIN ledger_payment p ON p.id = s.payment WHERE s.agreement = ? AND s.target = 'rent' AND s.released_at IS NULL AND p.cancelled_at IS NULL AND p.booked_on >= ? ORDER BY p.booked_on, s.id`, a.id, countsFrom(a));

/** The newest entry per posting and flag counts. → Map ref → { no_auto, no_overdue } */
function flagsOf(a, now) {
  const out = new Map();
  for (const f of all('SELECT * FROM ledger_flag WHERE agreement = ? ORDER BY id', a.id)) {
    const entry = out.get(f.ref) || {};
    entry[f.flag] = f.active && (!f.until || f.until >= now) ? { reason: f.reason, until: f.until } : null;
    out.set(f.ref, entry);
  }
  return out;
}

/** Instalment plans still in force → Map ref → parts */
const plansOf = (a) => new Map(all("SELECT data FROM ledger_booking WHERE agreement = ? AND type = 'installments' AND cancelled_at IS NULL ORDER BY id", a.id)
  .map((b) => JSON.parse(b.data)).map((d) => [d.ref, d.parts]));

function claimsOf(items, flags, plans) {
  const out = []; const broken = [];
  for (const i of items.filter((x) => x.amount_cents > 0)) {
    const ref = refOf(i);
    const claim = { ref, item: i.id, date: i.source === 'monthly' ? `${i.month}-01` : i.date, month: i.month, kind: i.kind, year: i.year, no_auto: !!flags.get(ref)?.no_auto };
    const parts = plans.get(ref) || [];
    const planned = parts.reduce((s, p) => s + p.amount_cents, 0);
    if (planned > i.amount_cents) broken.push(i);
    const usable = planned <= i.amount_cents ? parts : [];
    const rest = i.amount_cents - (usable === parts ? planned : 0);
    if (rest > 0) out.push({ ...claim, due: i.due_on, cents: rest });
    for (const p of usable) out.push({ ...claim, due: p.due_on, cents: p.amount_cents, instalment: true });
  }
  return { claims: out, broken };
}

function moneyOf(items, shares) {
  const credits = items.filter((i) => i.amount_cents < 0).map((i) => ({
    type: i.kind === 'reduction' ? 'reduction' : i.statement && i.parent_slot ? 'correction' : 'credit',
    ref: refOf(i), date: i.source === 'monthly' || i.kind === 'reduction' ? `${i.month}-01` : i.date, cents: -i.amount_cents, month: i.month, parent: i.parent_slot }));
  const payments = shares.map((s) => {
    const stated = s.item_slot ? { ref: s.item_slot } : s.month || s.kind ? { month: s.month, kind: s.kind, year: s.year } : wishOf(s.payment_text, s.booked_on);
    return { type: s.payment_cents > 0 ? 'payment' : 'payout', ref: `z:${s.id}`, date: s.booked_on, cents: s.amount_cents, wish: stated };
  });
  return [...credits, ...payments];
}

function compute(a, now) {
  const items = countedItems(a);
  const shares = sharesOf(a);
  const flags = flagsOf(a, now);
  const { claims, broken } = claimsOf(items, flags, plansOf(a));
  const result = allocate(claims, moneyOf(items, shares));
  const paid = shares.reduce((s, x) => s + (x.payment_cents > 0 ? x.amount_cents : -x.amount_cents), 0);
  const balance = items.reduce((s, i) => s + i.amount_cents, 0) - paid;
  const open = result.claims.filter((c) => c.open > 0).map((c) => ({ ...c, number: numberOf('item', c.item), no_overdue: flags.get(c.ref)?.no_overdue || null,
    overdue: c.due < now && !flags.get(c.ref)?.no_overdue })).sort((x, y) => x.due.localeCompare(y.due));
  const overdue = open.filter((c) => c.overdue);
  const due = open.filter((c) => c.due <= now).reduce((s, c) => s + c.open, 0);
  return { items, shares, flags, broken, claims: result.claims, allocations: result.allocations, unapplied: result.unapplied, balance, open,
    due_cents: due, overdue_cents: overdue.reduce((s, c) => s + c.open, 0), oldest: overdue[0] || null, paid };
}

const remembered = memo(compute, (a, now) => `${a.id}:${now}`);
const stateOf = (a, now = today()) => remembered(a, now);

module.exports = { stateOf, sharesOf };
