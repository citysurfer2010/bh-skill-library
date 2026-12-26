'use strict';
/** Runs that could not reach BH Versand or BH Kontakte. A person is told after two days, or from seven days before the start. */
const { one, run } = require('./db');
const { addDays } = require('./dates');

const attemptOf = (agreement, day) => one('SELECT * FROM rent_attempt WHERE agreement = ? AND valid_from = ?', agreement, day);
const clear = (agreement, day) => run('DELETE FROM rent_attempt WHERE agreement = ? AND valid_from = ?', agreement, day);

/** BH Kontakte can be read again: the note about it is out of date. */
const readable = (agreement, day) => run("DELETE FROM rent_attempt WHERE agreement = ? AND valid_from = ? AND note LIKE 'BH Kontakte%'", agreement, day);

/** Notes the failed try → true when it is time for an action. */
function missed(group, today, note) {
  const { id } = group.agreement;
  run(`INSERT INTO rent_attempt (agreement, valid_from, first_day, last_day, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (agreement, valid_from) DO UPDATE SET last_day = excluded.last_day, note = excluded.note`, id, group.date, today, today, String(note || '').slice(0, 300));
  return today >= addDays(attemptOf(id, group.date).first_day, 2) || today >= addDays(group.date, -7);
}

module.exports = { readable, missed, clear, attemptOf };
