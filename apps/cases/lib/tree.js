'use strict';
/** Main and sub cases: at most three levels, no circles; progress and next due date of the open ones. */
const { getDb } = require('./db');
const { canSee } = require('./access');
const { fail } = require('./errors');

const MAX_DEPTH = 3;
const isClosed = (c) => c.phase === 'done' || c.phase === 'cancelled';
const childrenOf = (id) => getDb().prepare('SELECT * FROM cases WHERE parent_id = ? ORDER BY id').all(id);
const parentOf = (c) => (c.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(c.parent_id) : null);

function descendants(id, level = 0) {
  if (level >= MAX_DEPTH) return [];
  return childrenOf(id).flatMap((c) => [c, ...descendants(c.id, level + 1)]);
}
/** 1 for a main case. */
function depthOf(c) {
  let n = 1;
  for (let p = parentOf(c); p && n <= MAX_DEPTH; p = parentOf(p)) n += 1;
  return n;
}
const heightOf = (id, level = 0) => (level >= MAX_DEPTH ? 0 : 1 + Math.max(0, ...childrenOf(id).map((c) => heightOf(c.id, level + 1))));

/** May `child` (null = a new case) hang under `parent`? Throws otherwise. `open` = the child is not closed. */
function checkParent(child, parent, { open }) {
  if (child && (parent.id === child.id || descendants(child.id).some((d) => d.id === parent.id))) throw fail('Ein Vorgang kann nicht sein eigener Untervorgang sein');
  if (depthOf(parent) + (child ? heightOf(child.id) : 1) > MAX_DEPTH) throw fail(`Höchstens ${MAX_DEPTH} Ebenen`);
  if (open && isClosed(parent)) throw fail('Der Hauptvorgang ist abgeschlossen, bitte zuerst wieder öffnen', 409, { code: 'parent_closed' });
}

/** Progress counts the direct sub cases that were not cancelled; the next date looks at all open ones below. */
function summary(c, viewer) {
  const direct = childrenOf(c.id).filter((x) => canSee(x, viewer) && x.phase !== 'cancelled');
  const open = descendants(c.id).filter((x) => canSee(x, viewer) && !isClosed(x));
  return {
    progress: direct.length ? { done: direct.filter((x) => x.phase === 'done').length, total: direct.length } : null,
    next_due: open.map((x) => x.due_on).filter(Boolean).sort()[0] || null,
  };
}

module.exports = { isClosed, childrenOf, descendants, depthOf, checkParent, summary };
