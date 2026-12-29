'use strict';
/** What is known about earlier notices of a tenancy: the row that still holds, what former rows created, the fixed term before. */
const { one, all } = require('./db');

/** The row not taken back, whatever happened to the tenancy since. */
const openRowOf = (a) => one('SELECT * FROM notice WHERE agreement = ? AND withdrawn_at IS NULL', a.id);

/** The row that still holds: the date of the notice was not removed or changed by hand since it was recorded. */
function activeOf(a) {
  const row = a.terminated_on && openRowOf(a);
  if (!row) return null;
  return one("SELECT 1 AS x FROM events WHERE object = 'agreement' AND record = ? AND field = 'terminated_on' AND at > ?", a.id, row.created_at) ? null : row;
}

/** Cases and Gmail drafts of the other notice rows of this tenancy. */
function earlierOf(a, id = 0) {
  const rows = all('SELECT progress FROM notice WHERE agreement = ? AND id <> ? ORDER BY id', a.id, id).map((r) => JSON.parse(r.progress));
  return { cases: new Set(rows.flatMap((p) => Object.values(p).map((s) => s.number)).filter(Boolean)), drafts: rows.map((p) => p.mail).filter((m) => m?.draft_id) };
}

/** The fixed end a tenancy had before a notice entered by hand, read from its history; null when there was none. */
function fixedBefore(a) {
  const events = all("SELECT id, at, field, old_value, new_value FROM events WHERE object = 'agreement' AND record = ? AND field IN ('terminated_on', 'end_on') ORDER BY id", a.id);
  const set = events.filter((e) => e.field === 'terminated_on' && !e.old_value && e.new_value).at(-1);
  if (!set) return null;
  const ends = events.filter((e) => e.field === 'end_on');
  // Entered in one step: of all changes within a second the nearest one, else a notice taken back just before looks like a fixed term.
  const gap = (e) => Math.abs(Date.parse(e.at) - Date.parse(set.at));
  const same = ends.filter((e) => gap(e) < 1000).sort((x, y) => gap(x) - gap(y) || Math.abs(x.id - set.id) - Math.abs(y.id - set.id))[0];
  if (same) return same.old_value || null;
  const before = ends.filter((e) => e.at < set.at).at(-1);
  if (before) return before.new_value || null;
  const after = ends.find((e) => e.at > set.at);
  return (after ? after.old_value : a.end_on) || null;
}

module.exports = { openRowOf, activeOf, earlierOf, fixedBefore };
