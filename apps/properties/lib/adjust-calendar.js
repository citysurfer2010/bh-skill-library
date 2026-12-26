'use strict';
/** Periods after §§ 187, 188 BGB (never months of 30 days) and rounding in favour of the tenant. */
const { holidays } = require('./ledger-calendar');

/** Monday to Friday and no holiday of all federal states. */
const working = (day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) && !holidays(Number(day.slice(0, 4))).has(day);

const { lastDay } = require('./prorate');
const { addDays } = require('./dates');

const monthStart = (day, n = 0) => {
  const at = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}-01`;
};
const monthEnd = (day, n = 0) => addDays(monthStart(day, n + 1), -1);

/**
 * The first day on which a period of n months that began with `day` (that day counts, § 187 Abs. 2) is over. Without a
 * corresponding day in the last month the period ends with that month (§ 188 Abs. 3): then the first of the next one.
 */
function after(day, months) {
  const target = monthStart(day, months);
  const d = Number(day.slice(8));
  return d > lastDay(target.slice(0, 7)) ? monthStart(target, 1) : `${target.slice(0, 8)}${day.slice(8)}`;
}

const nextFirst = (day) => (day.endsWith('-01') ? day : monthStart(day, 1));
const latest = (...days) => days.sort().at(-1);

/** floor(amount × num / den), exact, also for negative amounts */
function floorShare(amount, num, den) {
  const a = BigInt(amount) * BigInt(num); const d = BigInt(den);
  const q = a / d;
  return Number(a % d !== 0n && a < 0n ? q - 1n : q);
}

const addDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
/** § 193 BGB: a period for a declaration that ends on a day off runs to the next working day. */
function nextWorking(day) {
  let d = day;
  while (!working(d)) d = addDay(d);
  return d;
}
/** The tenant consents until the end of the second month after receipt (§ 558b Abs. 2 BGB). */
const consentEnd = (received) => nextWorking(monthEnd(received, 2));

module.exports = { nextWorking, consentEnd, monthStart, monthEnd, after, nextFirst, latest, floorShare };
