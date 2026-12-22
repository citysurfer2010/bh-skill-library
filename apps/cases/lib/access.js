'use strict';
/** Who sees a case: admins (checked at the door, server.js); a private case only its creator. */
const { getDb } = require('./db');
const { fail } = require('./errors');

const canSee = (c, viewer) => !!c && (!c.private || c.created_by === viewer.email);
/** The same as SQL condition over the table with prefix p. */
const visibleSql = (viewer, p = '') => ({ sql: `(${p}private = 0 OR ${p}created_by = ?)`, args: [viewer.email] });

/** ref = V000001 or numeric id → row, or 404: a case the person may not see does not exist for them. */
function load(ref, viewer) {
  const s = String(ref ?? '').toUpperCase();
  const db = getDb();
  const c = /^V\d{6,}$/.test(s) ? db.prepare('SELECT * FROM cases WHERE number = ?').get(s) : db.prepare('SELECT * FROM cases WHERE id = ?').get(Number(s) || 0);
  if (!canSee(c, viewer)) throw fail('Vorgang nicht gefunden', 404);
  return c;
}

module.exports = { canSee, visibleSql, load };
