'use strict';
/** Create and delete cases, add comments. Changes are in lib/case-update.js. */
const { getDb, tx, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const tree = require('./tree');
const rules = require('./rules');
const events = require('./events');
const links = require('./links');
const view = require('./view');
const parents = require('./parents');
const { fields, checkSubtype, raised } = require('./case-fields');

const numberOf = (id) => `V${String(id).padStart(6, '0')}`;

function insert(row, actor) {
  const db = getDb(); const at = nowIso();
  const full = { ...row, created_by: actor.email, updated_by: actor.email, created_at: at, updated_at: at };
  const keys = Object.keys(full);
  const id = Number(db.prepare(`INSERT INTO cases (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => full[k])).lastInsertRowid);
  db.prepare('UPDATE cases SET number = ? WHERE id = ?').run(numberOf(id), id);
  events.add(id, actor, { kind: 'created', text: full.title });
  return db.prepare('SELECT * FROM cases WHERE id = ?').get(id);
}

/** Needed: title, type, who (assignee_kind). `parent` makes a sub case, which takes type, person and privacy from it. */
function create(input, actor) {
  return tx(() => {
    const key = String(input.external_key || '').trim().slice(0, 200) || null;
    const known = key && getDb().prepare('SELECT * FROM cases WHERE created_by = ? AND external_key = ?').get(actor.email, key);
    if (known) return { ...view.detail(known, actor), duplicate: true };
    const parent = input.parent ? load(input.parent, actor) : null;
    const type = types.get(input.type || (parent && (types.get(parent.type).child_type || parent.type)));
    if (!type || !type.active) throw fail('Vorgangsart fehlt oder ist unbekannt');
    parents.require(type, parent);
    const open = parents.openOne(type, parent, actor);
    if (open) return { ...view.detail(open, actor), duplicate: true };
    const taken = parents.inherit(type, parent);
    const given = { ...input, topic: input.topic || parent?.topic || '' };
    if (Object.keys(taken.fields).length) given.fields = { ...taken.fields, ...input.fields };
    given.title = String(input.title || '').trim() || (given.topic && type.title_template.replace('{topic}', given.topic)) || '';
    if (given.assignee_kind === undefined && !parent) throw fail('Wer ist dran fehlt');
    const f = fields(given, type, actor);
    // without an own choice the person of the main case stays, also when somebody else adds the sub case
    if (given.assignee_kind === undefined) Object.assign(f, { assignee_kind: parent.assignee_kind, assignee_ref: parent.assignee_ref, assignee_label: parent.assignee_label });
    if (parent?.private) f.private = 1;
    const status = input.status ? types.statusOf(type, input.status) : type.statuses[0];
    if (!status || status.phase === 'done' || status.phase === 'cancelled' || status.after) throw fail('Mit diesem Status kann ein Vorgang nicht beginnen');
    checkSubtype(type, f.subtype);
    const values = JSON.parse(f.fields || '{}');
    if (input.priority === undefined) { const priority = raised(type, values, 'normal'); if (priority) f.priority = priority; }
    rules.checkStatus(type, status, null, values);
    rules.applyDue(f, type, f.topic);
    if (parent) tree.checkParent(null, parent, { open: !type.extra.parent?.independent });
    const c = insert({ ...f, type: type.key, status: status.key, phase: status.phase, parent_id: parent?.id ?? null, external_key: key }, actor);
    // the history of a case others see never names a private one
    if (parent && (!c.private || parent.private)) events.add(parent.id, actor, { kind: 'child', new: c.number, text: c.title });
    for (const link of [...taken.links, ...[].concat(input.links || [])]) links.add(c, link, actor);
    // the template of the type: steps as sub cases, only for a new main case
    // skip_steps: titles of the template the caller covers with cases of their own
    const skip = [].concat(input.skip_steps || []);
    if (!parent && input.checklist !== false) for (const title of type.checklist.filter((t) => !skip.includes(t))) {
      insert({ type: type.key, title, topic: c.topic, status: status.key, phase: status.phase, parent_id: c.id, private: c.private, assignee_kind: c.assignee_kind, assignee_ref: c.assignee_ref, assignee_label: c.assignee_label }, actor);
    }
    return view.detail(c, actor);
  });
}

function comment(ref, input, actor) {
  const c = load(ref, actor);
  const text = String(input.text || '').trim();
  if (!text) throw fail('Die Notiz ist leer');
  events.add(c.id, actor, { kind: 'comment', text });
  return view.detail(c, actor);
}

/** Only an own, empty case nobody else worked on; otherwise it is cancelled, not deleted. */
function remove(ref, actor) {
  return tx(() => {
    const c = load(ref, actor);
    if (!view.deletable(c, actor)) throw fail('Löschen geht nur bei eigenen, leeren Vorgängen. Bitte abbrechen.', 409);
    if (c.private) getDb().prepare('INSERT INTO deleted_private (number, created_by) VALUES (?, ?)').run(c.number, c.created_by);
    getDb().prepare('DELETE FROM cases WHERE id = ?').run(c.id);
    return { deleted: c.number };
  });
}

module.exports = { create, comment, remove };
