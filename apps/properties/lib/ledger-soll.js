'use strict';
/**
 * What a month owes: only from the positions valid in it, by days (lib/prorate), and from the rent reductions that were entered.
 * Pure reading; lib/ledger-post writes it, the preview of the coming months only shows it.
 */
const { all } = require('./db');
const { days, overlap } = require('./dates');
const { share } = require('./prorate');
const cal = require('./ledger-calendar');
const { KINDS } = require('./ledger-common');

/** The gross rent a percentage reduction is taken from: cold rent with advances and flat fees (BGH XII ZR 225/03). */
const GROSS = ['cold_rent', 'service_advance', 'heating_advance', 'flat_fee'];

const termsOf = (a) => all('SELECT * FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY valid_from, id', a.id);
const reductionsOf = (a) => all("SELECT * FROM ledger_booking WHERE agreement = ? AND type = 'reduction' AND cancelled_at IS NULL ORDER BY id", a.id).map((b) => ({ ...b, ...JSON.parse(b.data) }));

/** Σ amount × days of the positions within a window → { sum, days, refs } */
function weigh(terms, window) {
  let sum = 0; let covered = 0; const refs = [];
  for (const t of terms) {
    const part = overlap(window, { from: t.valid_from, to: t.valid_to });
    if (!part) continue;
    const n = days(part.from, part.to);
    sum += t.amount_cents * n; covered += n; refs.push(t.number);
  }
  return { sum, days: covered, refs };
}

/** The full agreed amount of one day: no reduction, no part month. */
const agreedOn = (terms, day) => terms.filter((t) => t.kind !== 'reduction' && t.valid_from <= day && (!t.valid_to || t.valid_to >= day)).reduce((s, t) => s + t.amount_cents, 0);

/** The part of the month the tenancy covers. */
const spanOf = (a, month) => overlap({ from: cal.firstOf(month), to: cal.endOf(month) }, { from: a.start_on, to: a.end_on });

/** One month of one tenancy → rows with a slot each; blocked: reductions that a position „Mietminderung“ already covers. */
function monthRows(a, month, terms = termsOf(a), reductions = reductionsOf(a)) {
  const span = spanOf(a, month);
  if (!span) return { rows: [], blocked: [] };
  const length = days(cal.firstOf(month), cal.endOf(month));
  const due = cal.dueDay(month, a.start_on);
  const base = { month, date: due, due_on: due, month_days: length, source: 'monthly' };
  const groups = new Map();
  for (const t of terms) groups.set(`${t.kind}:${t.unit || 0}`, [...(groups.get(`${t.kind}:${t.unit || 0}`) || []), t]);
  const rows = [];
  for (const [key, list] of groups) {
    const w = weigh(list, span);
    if (!w.sum) continue;
    const reduction = list[0].kind === 'reduction';
    const cents = share(w.sum, 1, length);
    rows.push({ ...base, slot: `m:${a.id}:${month}:${key}`, class: reduction ? 'credit' : 'claim', kind: list[0].kind, unit: list[0].unit, amount_cents: reduction ? -cents : cents,
      share_days: Math.min(w.days, length), term_refs: JSON.stringify(w.refs), text: `${KINDS[list[0].kind]} ${month.slice(5)}.${month.slice(0, 4)}` });
  }
  const blocked = [];
  for (const r of reductions) {
    const window = overlap(span, { from: r.from, to: r.to });
    if (!window) continue;
    if (weigh(terms.filter((t) => t.kind === 'reduction'), window).days) { blocked.push({ booking: r.id, month }); continue; }
    let cents; let covered = days(window.from, window.to); let refs = [];
    if (r.percent) {
      const w = weigh(terms.filter((t) => GROSS.includes(t.kind)), window);
      // percent with two decimals as whole hundredths, rounded once
      cents = share(w.sum, Math.round(r.percent * 100), length * 10000); refs = w.refs;
    } else cents = share(r.monthly_cents * covered, 1, length);
    if (!cents) continue;
    rows.push({ ...base, slot: `r:${r.id}:${month}`, class: 'credit', kind: 'reduction', amount_cents: -cents, share_days: covered, term_refs: JSON.stringify(refs), booking: r.id, source: 'manual',
      text: `Mietminderung ${month.slice(5)}.${month.slice(0, 4)}${r.percent ? ` (${String(r.percent).replace('.', ',')} %)` : ''}${r.disputed ? ', strittig' : ''}: ${r.reason}` });
  }
  return { rows, blocked };
}

/** The coming months as they would be booked today; nothing is stored. */
function preview(a, today, count = 12) {
  const terms = termsOf(a); const reductions = reductionsOf(a);
  return Array.from({ length: count }, (_, i) => cal.nextMonth(cal.monthOf(today), i + 1)).map((month) => {
    const { rows } = monthRows(a, month, terms, reductions);
    return { month, due_on: rows[0]?.due_on || null, total_cents: rows.reduce((s, r) => s + r.amount_cents, 0), lines: rows.map((r) => ({ kind: r.kind, label: KINDS[r.kind], amount_cents: r.amount_cents })) };
  }).filter((m) => m.lines.length);
}

module.exports = { monthRows, preview, termsOf, reductionsOf, spanOf, agreedOn, GROSS };
