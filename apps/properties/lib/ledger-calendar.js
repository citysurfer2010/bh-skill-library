'use strict';
/** Months and the day the rent is due: the third working day (§ 556b Abs. 1 BGB; a Saturday does not count, BGH VIII ZR 129/09). */
const { addDays, addMonths } = require('./dates');
const { lastDay } = require('./prorate');

const monthOf = (day) => day.slice(0, 7);
const firstOf = (month) => `${month}-01`;
const endOf = (month) => `${month}-${lastDay(month)}`;
const nextMonth = (month, n = 1) => addMonths(`${month}-01`, n).slice(0, 7);
function monthsBetween(from, to) {
  const out = [];
  for (let m = from; m <= to; m = nextMonth(m)) out.push(m);
  return out;
}

/** Gauss: Easter Sunday of a year. */
function easter(y) {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return `${y}-${String(month).padStart(2, '0')}-${String(((h + l - 7 * m + 114) % 31) + 1).padStart(2, '0')}`;
}

/** Holidays of all federal states only. */
function holidays(year) {
  const e = easter(year);
  return new Set([`${year}-01-01`, addDays(e, -2), addDays(e, 1), `${year}-05-01`, addDays(e, 39), addDays(e, 50), `${year}-10-03`, `${year}-12-25`, `${year}-12-26`]);
}

const working = (day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) && !holidays(Number(day.slice(0, 4))).has(day);

function thirdWorkingDay(month) {
  let day = firstOf(month); let count = 0;
  for (;;) {
    if (working(day)) { count += 1; if (count === 3) return day; }
    day = addDays(day, 1);
  }
}

/** A tenancy that begins within the month pays from its first day, at the earliest on the third working day. */
function dueDay(month, startOn) {
  const third = thirdWorkingDay(month);
  return startOn > third && monthOf(startOn) === month ? startOn : third;
}

module.exports = { monthOf, firstOf, endOf, nextMonth, monthsBetween, holidays, thirdWorkingDay, dueDay };
