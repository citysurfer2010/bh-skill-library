'use strict';
/** The list of cases with its filters; the page and the tools use the same ones. */
const { getDb } = require('./db');
const { visibleSql } = require('./access');
const view = require('./view');
const costs = require('./costs');
const { addDays, berlinDay } = require('./dates');

const PHASES = ['open', 'in_progress', 'waiting', 'done', 'cancelled'];
const WHO = ['zottel', 'agent', 'person', 'external'];
const PRIORITY = "CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END";

/**
 * q, type, subtype ("type:subtype"), unit (unit_key), who (me = mine; zottel, agent, person, external), due (overdue | week), top (main cases only),
 * phase (comma separated; without it everything not cancelled), limit.
 */
function list(filter, viewer) {
  const f = Object.fromEntries(Object.entries(filter || {}).map(([k, v]) => [k, String(Array.isArray(v) ? v[0] : v ?? '')]));
  const vis = visibleSql(viewer); const where = [vis.sql]; const args = [...vis.args];
  const phases = f.phase ? f.phase.split(',').filter((p) => PHASES.includes(p)) : PHASES.slice(0, 4);
  where.push(`phase IN (${phases.map(() => '?').join(', ') || "''"})`); args.push(...phases);
  if (f.type) { where.push('type = ?'); args.push(f.type); }
  if (f.subtype) { const [type, sub = ''] = f.subtype.split(':'); where.push('type = ? AND subtype = ?'); args.push(type, sub); }
  if (f.unit) { where.push("EXISTS (SELECT 1 FROM case_links l WHERE l.case_id = cases.id AND l.kind = 'unit' AND l.ref = ?)"); args.push(f.unit); }
  if (f.who === 'me') { where.push("assignee_kind IN ('me', 'person') AND assignee_ref = ?"); args.push(viewer.email); } else if (WHO.includes(f.who)) { where.push('assignee_kind = ?'); args.push(f.who); }
  if (f.due) {
    const today = berlinDay();
    where.push(`phase NOT IN ('done', 'cancelled') AND due_on IS NOT NULL AND ${f.due === 'overdue' ? 'due_on < ?' : 'due_on >= ? AND due_on <= ?'}`);
    args.push(today); if (f.due !== 'overdue') args.push(addDays(today, 7));
  }
  if (f.top === '1' || f.top === 'true') where.push('parent_id IS NULL');
  for (const w of (f.q || '').trim().split(/\s+/).filter(Boolean)) {
    where.push('(title LIKE ? OR number LIKE ? OR description LIKE ? OR next_step LIKE ? OR topic LIKE ? OR EXISTS (SELECT 1 FROM case_links k WHERE k.case_id = cases.id AND k.label LIKE ?))');
    for (let i = 0; i < 6; i += 1) args.push(`%${w}%`);
  }
  const limit = Math.min(Math.max(Number(f.limit) || 500, 1), 1000);
  const rows = getDb().prepare(`SELECT * FROM cases WHERE ${where.join(' AND ')} ORDER BY phase IN ('done', 'cancelled'), coalesce(due_on, '9999'), ${PRIORITY}, id DESC`).all(...args);
  return { total: rows.length, cost_cents: costs.totalOf(rows, viewer), items: rows.slice(0, limit).map((c) => view.brief(c, viewer)) };
}

/** Flats that appear on visible cases (filter "Wohnung"). */
function units(viewer) {
  const vis = visibleSql(viewer, 'c.');
  return getDb().prepare(`SELECT l.ref, max(l.label) AS label FROM case_links l JOIN cases c ON c.id = l.case_id WHERE l.kind = 'unit' AND ${vis.sql} GROUP BY l.ref ORDER BY label`).all(...vis.args)
    .map((r) => ({ ref: r.ref, label: r.label || r.ref }));
}

module.exports = { list, units };
