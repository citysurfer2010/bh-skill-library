'use strict';
/** Is money of one of these cases still to be paid? Orders of the case, and linked ones nobody has looked at (BH Finanzen not asked). */
const { getDb } = require('./db');
const { dead } = require('./payment-core');

function anyOpen(cases) {
  const db = getDb();
  return cases.some((c) => db.prepare('SELECT 1 FROM case_payments WHERE case_id = ? AND paid_on IS NULL').get(c.id)
    || db.prepare("SELECT cast(l.ref AS INTEGER) AS id FROM case_links l WHERE l.case_id = ? AND l.kind = 'payment' AND NOT EXISTS (SELECT 1 FROM case_payments p WHERE p.case_id = l.case_id AND p.finance_id = cast(l.ref AS INTEGER))")
      .all(c.id).some((l) => !dead.has(`${c.id}:${l.id}`)));
}

module.exports = { anyOpen };
