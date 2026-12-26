'use strict';
/** What the deposit of a tenancy says about a payment: the amounts it is paid in, whether something is still missing. Read only. */
const { all, one } = require('./db');

const receivedOf = (id) => one(`SELECT coalesce(sum(CASE WHEN reverses IS NULL THEN amount_cents ELSE -amount_cents END), 0) AS s FROM deposit_movement
  WHERE deposit = ? AND kind IN ('payment', 'guarantee_in')`, id).s;

const depositsOf = (a) => all('SELECT id, target_cents, installments FROM deposit WHERE agreement = ? AND archived_at IS NULL AND target_cents > 0', a.id);
const installmentOf = (d) => Math.round(d.target_cents / (d.installments > 1 ? d.installments : 1));
const amounts = (a) => depositsOf(a).flatMap((d) => [d.target_cents, installmentOf(d)]);
const open = (a) => depositsOf(a).some((d) => receivedOf(d.id) < d.target_cents);

/** A payment that is rent and deposit at once, or several deposit instalments: the parts to book one after the other. */
function split(candidate, cents, monthly, shown) {
  const d = depositsOf(candidate.a).find((x) => receivedOf(x.id) < x.target_cents);
  if (!d || monthly.includes(cents) || cents <= Math.max(...monthly)) return [];
  const step = installmentOf(d);
  const fits = (x) => x > 0 && x <= d.target_cents && x % step === 0;
  const part = (target, amount_cents, reason) => ({ target, ...shown, amount_cents, reasons: [reason] });
  const month = monthly.find((m) => fits(cents - m));
  if (month) return [part('rent', month, 'Anteil Miete'), part('deposit', cents - month, 'Anteil Kaution')];
  return fits(cents) ? [part('deposit', cents, 'Vielfaches der Kautionsrate')] : [];
}

module.exports = { amounts, open, split };
