'use strict';
/** The months of an account and the advances really paid, both read from how the money settles the claims. */
const { MONTHLY } = require('./ledger-allocate');
const { numberOf } = require('./ledger-common');

const BUCKET = { cold_rent: 'cold_rent_cents', service_advance: 'operating_cents', flat_fee: 'operating_cents', heating_advance: 'heating_cents' };
const STATUS = { paid: 'Bezahlt', partial: 'Teilweise', open: 'Offen', overdue: 'Überfällig', overpaid: 'Zu viel gezahlt' };

function monthsOf(state, now) {
  const months = new Map();
  const of = (month) => {
    if (!months.has(month)) months.set(month, { month, due_on: null, cold_rent_cents: 0, operating_cents: 0, heating_cents: 0, other_cents: 0, credits_cents: 0, total_cents: 0, paid_cents: 0, credited_cents: 0, open_cents: 0, payments: [], overdue: false, started: false });
    return months.get(month);
  };
  for (const i of state.items) {
    const m = of(i.month);
    if (i.amount_cents > 0) m[BUCKET[i.kind] || 'other_cents'] += i.amount_cents; else m.credits_cents += i.amount_cents;
    m.total_cents += i.amount_cents;
    if (i.source === 'monthly' && MONTHLY.includes(i.kind)) m.due_on = i.due_on;
  }
  for (const x of state.allocations) {
    if (!months.has(x.month)) continue;
    const m = of(x.month);
    m[x.type === 'payment' ? 'paid_cents' : 'credited_cents'] += x.cents;
    if (x.type !== 'payment') continue;
    const share = state.shares.find((s) => `z:${s.id}` === x.from);
    const known = m.payments.find((p) => p.share === share.id);
    if (known) known.cents += x.cents; else m.payments.push({ share: share.id, payment: numberOf('payment', share.payment), date: share.booked_on, method: share.method, cents: x.cents, total_cents: Math.abs(share.payment_cents) });
  }
  for (const c of state.open) {
    if (!months.has(c.month)) continue;
    const m = of(c.month);
    m.open_cents += c.open; m.overdue = m.overdue || c.overdue; m.started = m.started || c.due <= now;
  }
  const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  return rows.map(({ overdue, started, ...m }, i) => {
    let status = overdue ? 'overdue' : !m.open_cents ? 'paid' : m.paid_cents + m.credited_cents > 0 ? 'partial' : 'open';
    if (status === 'paid' && i === rows.length - 1 && state.unapplied > 0) status = 'overpaid';
    return { ...m, status, status_label: STATUS[status] };
  });
}

/** Money of this account that stands in no month: what is left of payments, and what was paid back. */
function unplacedOf(state) {
  const line = (s, type, cents) => ({ type, payment: numberOf('payment', s.payment), date: s.booked_on, method: s.method, cents, total_cents: Math.abs(s.payment_cents) });
  let remaining = state.unapplied;
  const credit = [...state.shares].reverse().filter((s) => s.payment_cents > 0).map((s) => {
    const used = state.allocations.filter((x) => x.from === `z:${s.id}`).reduce((sum, x) => sum + x.cents, 0);
    const cents = Math.max(0, Math.min(s.amount_cents - used, remaining));
    remaining -= cents;
    return cents ? line(s, 'credit', cents) : null;
  }).filter(Boolean);
  return [...credit, ...state.shares.filter((s) => s.payment_cents < 0).reverse().map((s) => line(s, 'payout', s.amount_cents))];
}

/** Advances paid by money (payments only, no credits) per year of the month they settle. For the utility statement, read only. */
function advancesOf(state) {
  const years = new Map();
  for (const x of state.allocations.filter((y) => y.type === 'payment' && ['service_advance', 'heating_advance'].includes(y.kind))) {
    const year = Number(x.month.slice(0, 4));
    const entry = years.get(year) || { year, service_cents: 0, heating_cents: 0, total_cents: 0 };
    entry[x.kind === 'service_advance' ? 'service_cents' : 'heating_cents'] += x.cents;
    entry.total_cents += x.cents;
    years.set(year, entry);
  }
  return [...years.values()].sort((a, b) => a.year - b.year);
}

module.exports = { monthsOf, advancesOf, unplacedOf };
