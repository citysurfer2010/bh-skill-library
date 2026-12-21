'use strict';
/**
 * The plan of a splitting, kept until all its parts exist (21.12.2026): a run that breaks off goes on with the same page ranges,
 * nested extracts included, and the same doubts.
 */
const { getDb, nowIso } = require('./db');

function save(owner, driveId, { mode, what, doubt, parts }) {
  const plan = { mode, what, doubt, parts: parts.map(({ from, to, what: w, doubt: d }) => ({ from, to, what: w, doubt: d })) };
  getDb().prepare('INSERT OR REPLACE INTO split_plans (owner, drive_id, plan, created_at) VALUES (?, ?, ?, ?)').run(owner, driveId, JSON.stringify(plan), nowIso());
}
function get(owner, driveId) {
  const r = getDb().prepare('SELECT plan FROM split_plans WHERE owner = ? AND drive_id = ?').get(owner, driveId);
  return r ? JSON.parse(r.plan) : null;
}
const drop = (owner, driveId) => getDb().prepare('DELETE FROM split_plans WHERE owner = ? AND drive_id = ?').run(owner, driveId);

module.exports = { save, get, drop };
