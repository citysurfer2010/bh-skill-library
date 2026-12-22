'use strict';
/** Calendar days as YYYY-MM-DD in Europe/Berlin (the form the database keeps). */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const berlinDay = (at = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(at);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A real day, not only the right shape (31.02. is refused). */
const isDay = (v) => DAY.test(v) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
/** → 'overdue' | 'soon' (today and the next 7 days) | '' */
function dueClass(due, closed, today = berlinDay()) {
  if (!due || closed) return '';
  if (due < today) return 'overdue';
  return due <= addDays(today, 7) ? 'soon' : '';
}
module.exports = { berlinDay, addDays, isDay, dueClass };
