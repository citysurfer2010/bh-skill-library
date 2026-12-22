'use strict';
/** Required documents of a case (list from its type): ticked or proven by a document. Never changes the status itself. */
const { getDb, tx } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const events = require('./events');
const links = require('./links');
const types = require('./types');

const PROOF = ['document', 'drive_file', 'url'];

function list(c, type) {
  const rows = new Map(getDb().prepare('SELECT * FROM case_checks WHERE case_id = ?').all(c.id).map((r) => [r.item, r]));
  return type.documents.map((item) => {
    const r = rows.get(item);
    return { item, done: !!(r?.done || r?.ref), kind: r?.kind || '', ref: r?.ref || '', label: r?.label || '', url: r?.ref ? links.href(r.kind, r.ref) : '' };
  });
}

/** All there and the case has not passed that status yet → offer it. */
function suggestion(c, type, documents) {
  const at = (key) => type.statuses.findIndex((s) => s.key === key);
  const target = type.statuses[at(type.documents_status)];
  if (!target || !documents.length || !documents.every((d) => d.done) || c.phase === 'done' || c.phase === 'cancelled' || at(c.status) >= at(target.key)) return null;
  return { status: target.key, label: target.label };
}

/** { item, done } ticks or unticks; { item, kind, ref|url, label } links the proof; kind "" removes it. */
function set(ref, input, actor) {
  const view = require('./view');
  return tx(() => {
    const c = load(ref, actor);
    const item = String(input.item || '');
    if (!types.get(c.type).documents.includes(item)) throw fail('Diese Unterlage gibt es bei dem Vorgang nicht');
    const db = getDb();
    const now = db.prepare('SELECT done, kind, ref, label FROM case_checks WHERE case_id = ? AND item = ?').get(c.id, item) || { done: 0, kind: '', ref: '', label: '' };
    const next = { ...now };
    if (input.kind) {
      if (!PROOF.includes(input.kind)) throw fail('Beleg: document, drive_file oder url');
      const link = links.check(input, c, actor);
      Object.assign(next, { kind: link.kind, ref: link.ref, label: link.label, done: 1 });
    } else if (input.kind === '') Object.assign(next, { kind: '', ref: '', label: '', done: 0 });
    if (input.done !== undefined) next.done = input.done === true || input.done === 1 ? 1 : 0;
    if (input.done === false) Object.assign(next, { kind: '', ref: '', label: '' });
    db.prepare('INSERT INTO case_checks (case_id, item, done, kind, ref, label) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(case_id, item) DO UPDATE SET done = excluded.done, kind = excluded.kind, ref = excluded.ref, label = excluded.label')
      .run(c.id, item, next.done, next.kind, next.ref, next.label);
    events.add(c.id, actor, { kind: 'check', field: item, new: next.done ? next.label || next.ref || 'Liegt vor' : 'Fehlt' });
    return view.detail(c, actor);
  });
}

module.exports = { list, suggestion, set };
