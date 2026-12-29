'use strict';
/**
 * The next statutory end of a residential tenancy (§ 573c Abs. 1 BGB): notice by the third working day of a month ends it with the
 * month after next. The landlord's period grows by three months after five and after eight years.
 */
const { holidays } = require('./ledger-calendar');
const { monthEnd } = require('./adjust-calendar');
const { addDays, addMonths } = require('./dates');

const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const free = (day) => weekday(day) === 0 || holidays(Number(day.slice(0, 4))).has(day);

/** Here a Saturday counts as a working day, but the period never ends on one (BGH VIII ZR 206/04). */
function lastDayForNotice(month) {
  let day = `${month}-01`; let seen = 0;
  for (;;) {
    if (!free(day)) seen += 1;
    if (seen >= 3 && !free(day) && weekday(day) !== 6) return day;
    day = addDays(day, 1);
  }
}

/** → YYYY-MM-DD. since: the day the flat was handed over, else the start of the tenancy. */
function statutoryEnd({ by, received, since }) {
  let months = received <= lastDayForNotice(received.slice(0, 7)) ? 2 : 3;
  if (by === 'landlord' && since) months += [8, 5].filter((years) => received >= addMonths(since, years * 12)).length * 3;
  return monthEnd(received, months);
}

module.exports = { statutoryEnd };
