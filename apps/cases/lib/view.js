'use strict';
/** A stored row → what the page and the tools get. */
const { getDb } = require('./db');
const types = require('./types');
const tree = require('./tree');
const costs = require('./costs');
const { hasNew } = require('./mail');
const rules = require('./rules');
const checks = require('./checks');
const events = require('./events');
const links = require('./links');
const tasks = require('./tasks');
const people = require('./people');
const { notices } = require('./notices');
const { canSee } = require('./access');
const { dueClass } = require('./dates');
const { ASSIGNEES } = require('./case-fields');

/** Who has to act, as a name. */
function who(c) {
  if (c.assignee_kind === 'zottel' || c.assignee_kind === 'agent') return ASSIGNEES[c.assignee_kind];
  if (c.assignee_kind === 'me') return people.get(c.assignee_ref)?.name || c.assignee_ref;
  return c.assignee_label;
}
const isMine = (c, viewer) => (c.assignee_kind === 'me' || c.assignee_kind === 'person') && c.assignee_ref === viewer.email;

/** The short form for cards and lists. */
function brief(c, viewer, type = types.get(c.type)) {
  const closed = tree.isClosed(c) || rules.dueMet(type, JSON.parse(c.fields), c.due_on);
  const parent = c.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(c.parent_id) : null;
  return {
    number: c.number, type: c.type, type_label: type.label, icon: type.icon, title: c.title, status: c.status, status_label: types.statusOf(type, c.status)?.label || c.status,
    subtype: c.subtype, subtype_label: type.subtypes.find((s) => s.key === c.subtype)?.label || '', group: type.group, phase: c.phase, priority: c.priority, assignee_kind: c.assignee_kind, assignee_ref: c.assignee_ref, assignee: who(c), mine: isMine(c, viewer),
    waiting_for: c.waiting_for, due_on: c.due_on, due_class: dueClass(c.due_on, closed), remind_on: c.remind_on, next_step: c.next_step, topic: c.topic, private: !!c.private,
    units: links.list(c, viewer).filter((l) => l.kind === 'unit').map((l) => ({ ref: l.ref, label: l.label || l.ref })),
    parent: parent && canSee(parent, viewer) ? { number: parent.number, title: parent.title } : null,
    ...tree.summary(c, viewer), cost_cents: costs.totalOf([c], viewer), new_reply: hasNew(c.id, viewer.email), updated_at: c.updated_at, closed_at: c.closed_at, version: c.version,
  };
}

/** Empty (no sub case, link or comment), own, and nothing of another person in its history. */
function deletable(c, viewer) {
  if (c.created_by !== viewer.email || tree.childrenOf(c.id).length) return false;
  if (getDb().prepare('SELECT 1 FROM case_costs WHERE case_id = ? UNION ALL SELECT 1 FROM case_payments WHERE case_id = ?').get(c.id, c.id)) return false;
  if (getDb().prepare("SELECT 1 FROM case_links WHERE case_id = ? OR (kind = 'case' AND ref = ?)").get(c.id, c.number)) return false;
  if (getDb().prepare('SELECT 1 FROM case_checks WHERE case_id = ? UNION ALL SELECT 1 FROM case_tasks WHERE case_id = ?').get(c.id, c.id)) return false;
  return !getDb().prepare("SELECT 1 FROM case_events WHERE case_id = ? AND (kind = 'comment' OR actor <> ?)").get(c.id, viewer.email);
}

/** The numbers of other cases a history entry names. */
function named(e) {
  if (e.kind === 'child') return [e.new_value];
  if ((e.kind === 'link' || e.kind === 'unlink') && e.field === 'case') return [e.new_value || e.old_value];
  return e.field === 'parent' ? [e.old_value, e.new_value].filter(Boolean) : [];
}
/** The history as this person may read it: an entry that names a case they may not see (made private later, or deleted while
 * private) says only that. The stored history stays as it is. */
function history(c, viewer) {
  const find = getDb().prepare('SELECT private, created_by FROM cases WHERE number = ? UNION ALL SELECT 1, created_by FROM deleted_private WHERE number = ?');
  const hidden = (number) => { const other = find.get(number, number); return !!other && !canSee(other, viewer); };
  return events.list(c.id).map((e) => (named(e).some(hidden)
    ? { at: e.at, actor: e.actor, actor_name: e.actor_name, via: e.via, kind: 'hidden', field: '', old_value: '', new_value: '', text: '' } : e));
}

/** Everything about one case. */
function detail(row, viewer) {
  const c = getDb().prepare('SELECT * FROM cases WHERE id = ?').get(row.id);
  const type = types.get(c.type);
  const values = JSON.parse(c.fields); const documents = checks.list(c, type);
  const main = c.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(c.parent_id) : null;
  return {
    ...brief(c, viewer, type), description: c.description, assignee_label: c.assignee_label, fields: values, results: rules.results(type, values),
    documents, documents_label: type.extra.documents_label || 'Unterlagen', notices: notices(type, values, main && canSee(main, viewer) ? JSON.parse(main.fields) : {}),
    followups: type.extra.followups || [], has_payment: !!type.extra.payment, costs: costs.list(c, viewer), suggestion: checks.suggestion(c, type, documents), close_reason: c.close_reason,
    created_by: people.get(c.created_by)?.name || c.created_by, created_at: c.created_at, own: c.created_by === viewer.email, depth: tree.depthOf(c), can_delete: deletable(c, viewer),
    tasks: tasks.list(c, viewer),
    children: tree.childrenOf(c.id).filter((x) => canSee(x, viewer)).map((x) => brief(x, viewer)),
    links: links.list(c, viewer), events: history(c, viewer),
  };
}

module.exports = { brief, detail, deletable, who };
