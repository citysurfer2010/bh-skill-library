'use strict';
/** Types that only live below a certain main case (extra.parent), e.g. an objection below its statement. */
const { getDb } = require('./db');
const { fail } = require('./errors');
const { canSee } = require('./access');
const types = require('./types');
const tree = require('./tree');

const ruleOf = (type) => type.extra.parent || null;
/** Stays open on its own when the main case is closed. */
const independent = (c) => !!ruleOf(types.get(c.type))?.independent;

function require_(type, parent) {
  const r = ruleOf(type);
  if (!r?.required || (parent && parent.type === r.type)) return;
  throw fail(`„${type.label}“ braucht eine „${types.get(r.type)?.label || r.type}“ als Hauptvorgang`);
}

/** The open case of this type already below the main case, or null. */
function openOne(type, parent, actor, except = 0) {
  if (!ruleOf(type)?.one_open || !parent) return null;
  const hit = getDb().prepare("SELECT * FROM cases WHERE parent_id = ? AND type = ? AND phase NOT IN ('done', 'cancelled') AND id <> ?").get(parent.id, type.key, except);
  if (hit && !canSee(hit, actor)) throw fail(`Dazu gibt es schon einen offenen Vorgang „${type.label}“`, 409);
  return hit || null;
}

/** Field values and links the new case takes from its main case. */
function inherit(type, parent) {
  const r = ruleOf(type);
  if (!r?.inherit || !parent) return { fields: {}, links: [] };
  const values = JSON.parse(parent.fields);
  const fields = Object.fromEntries(r.inherit.filter((k) => values[k] !== undefined).map((k) => [k, values[k]]));
  // the flat often hangs on the main case only, or on the one above it
  let links = [];
  for (let p = parent; p && !links.length; p = p.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(p.parent_id) : null) {
    links = getDb().prepare("SELECT kind, ref, label FROM case_links WHERE case_id = ? AND kind = 'unit'").all(p.id).map((l) => ({ ...l }));
  }
  return { fields, links };
}

/** The open cases below `id` that close along, and the independent ones that stay. */
function openBelow(id) {
  const open = tree.descendants(id).filter((d) => !tree.isClosed(d));
  return { along: open.filter((d) => !independent(d)), stay: open.filter(independent) };
}

module.exports = { require: require_, openOne, inherit, openBelow, independent };
