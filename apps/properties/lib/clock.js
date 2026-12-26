'use strict';
/** The clock of the rent step reminders, settable in tests. Day and hour are those of Berlin. */
let fixed = null;
const now = () => (fixed ? new Date(fixed) : new Date());
const set = (iso) => { fixed = iso || null; };
function berlin() {
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(now()).split(' ');
  return { day, hour: Number(time.slice(0, 2)) };
}

module.exports = { now, set, berlin };
