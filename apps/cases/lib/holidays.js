'use strict';
/** Nationwide holidays in Germany and working days as § 573c BGB counts them: Saturday counts, Sunday and holidays not. */
const { addDays } = require('./dates');

const two = (n) => String(n).padStart(2, '0');
/** Easter Sunday (Gregorian, anonymous algorithm). */
function easter(y) {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return `${y}-${two(month)}-${two(((h + l - 7 * m + 114) % 31) + 1)}`;
}
function holidays(y) {
  const e = easter(y);
  return new Set([`${y}-01-01`, addDays(e, -2), addDays(e, 1), `${y}-05-01`, addDays(e, 39), addDays(e, 50), `${y}-10-03`, `${y}-12-25`, `${y}-12-26`]);
}
/** The n-th working day of the month of `day`. */
function workingDayOfMonth(day, n) {
  const free = holidays(Number(day.slice(0, 4)));
  let d = `${day.slice(0, 7)}-01`; let seen = 0;
  for (;;) {
    if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 0 && !free.has(d)) seen += 1;
    if (seen === n) return d;
    d = addDays(d, 1);
  }
}

module.exports = { holidays, workingDayOfMonth };
