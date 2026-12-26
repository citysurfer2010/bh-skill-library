'use strict';
/**
 * A statement settled with the advances really paid (not with what the contract says) only credits those. The advances of its period
 * that were never paid are then part of its result and may not be asked for a second time: they are countered in the account.
 * Sum = advance claims of the period − advances the statement credits, never more than the contract's advances minus them.
 */
const { all, one } = require('./db');
const { euro } = require('./format');
const { today } = require('./dates');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const { countedItems, refOf, cutoffOf, settingsOf } = require('./ledger-common');

const SIDES = { service_advance: 'utility_arrangement', heating_advance: 'heating_arrangement' };

/** → the advances the statement credits as really paid, or null when it was settled by what the contract says */
function paidIn(s) {
  if (s.paid_override_cents !== null && s.paid_override_cents !== undefined) return s.paid_override_cents;
  const line = one("SELECT sum(amount_cents) AS s, count(*) AS n FROM utility_line WHERE utility_statement = ? AND kind = 'prepayment' AND label LIKE 'Tatsächlich gezahlt%'", s.id);
  return line.n ? -line.s : null;
}

/**
 * Adds to out.rows / out.reversals what makes the countered sum of this period right. standing: the version whose result is in the
 * account (also by a booking by hand), null when there is none: then nothing stays countered.
 */
function of(a, s, standing, booked, out, notice) {
  if (s.repairs_only) return;
  const paid = standing && !standing.cancel_reason ? paidIn(standing) : null;
  const kinds = Object.keys(SIDES).filter((k) => a[SIDES[k]] === 'prepayment');
  const months = cal.monthsBetween(cal.monthOf(s.period_from), cal.monthOf(s.period_to));
  const claims = countedItems(a).filter((i) => i.source === 'monthly' && i.amount_cents > 0 && kinds.includes(i.kind) && months.includes(i.month))
    .sort((x, y) => y.month.localeCompare(x.month) || y.id - x.id);
  let want = 0;
  if (paid !== null) {
    const terms = soll.termsOf(a);
    const agreed = months.flatMap((m) => soll.monthRows(a, m, terms, []).rows).filter((r) => kinds.includes(r.kind)).reduce((sum, r) => sum + r.amount_cents, 0);
    if (paid > agreed) notice('statement_paid_above', `Die Abrechnung zieht ${euro(paid - agreed)} mehr Vorauszahlungen ab, als vereinbart waren. Bitte das Konto prüfen.`);
    const unpaid = Math.max(0, agreed - paid);
    want = Math.min(unpaid, claims.reduce((sum, i) => sum + i.amount_cents, 0));
    inOpening(a, s, months.filter((m) => m < settingsOf(a).ledger_from), kinds, terms, unpaid - want, out);
  }
  if (want === -booked.reduce((sum, i) => sum + i.amount_cents, 0)) return;
  for (const item of booked) out.reversals.push({ item, reason: 'Vorauszahlungen der Abrechnung neu berechnet' });
  if (!want) return;
  const cut = cutoffOf(a).items;
  const sent = standing.received_on || standing.sent_on;
  const day = sent && (!cut || sent >= cut) ? sent : today();
  let rest = want;
  for (const claim of claims) {
    const cents = Math.min(rest, claim.amount_cents);
    if (cents <= 0) break;
    rest -= cents;
    out.rows.push({ class: 'credit', kind: 'advance_offset', unit: claim.unit, month: claim.month, date: day, due_on: day, amount_cents: -cents, source: 'statement', statement: standing.id,
      slot: `a:${standing.id}:${refOf(claim)}`, parent_slot: refOf(claim), year: Number(s.period_to.slice(0, 4)),
      text: `Vorauszahlung ${claim.month.slice(5)}.${claim.month.slice(0, 4)} nicht gezahlt, in Abrechnung ${standing.number} berücksichtigt` });
  }
}

/** Unpaid advances of months before the start sit in the opening balance: a person confirms the credit against it. */
function inOpening(a, s, months, kinds, terms, unpaid, out) {
  const { opening_cents } = settingsOf(a);
  if (!months.length || opening_cents <= 0 || unpaid <= 0) return;
  const agreed = months.flatMap((m) => soll.monthRows(a, m, terms, []).rows).filter((r) => kinds.includes(r.kind)).reduce((sum, r) => sum + r.amount_cents, 0);
  const year = Number(s.period_to.slice(0, 4));
  const cents = Math.min(unpaid, agreed, opening_cents) + (out.opening.get(year) || 0);
  if (cents > 0) out.opening.set(year, cents);
}

module.exports = { of, paidIn };
