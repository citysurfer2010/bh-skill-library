'use strict';
/** Field history: who, when, which field, old → new. Only appended. */
const { run, all, nowIso } = require('./db');

const { TEXT_MAX } = require('./model/fields');

function add(object, record, actor, { kind, field = '', old = '', next = '' }) {
  run('INSERT INTO events (at, actor, via, object, record, kind, field, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    nowIso(), actor.email, actor.via || 'web', object, record, kind, field, String(old ?? '').slice(0, TEXT_MAX), String(next ?? '').slice(0, TEXT_MAX));
}

/** pairs: [[object, id], …] → newest first */
function list(pairs, limit = 200) {
  if (!pairs.length) return [];
  const where = pairs.map(() => '(e.object = ? AND e.record = ?)').join(' OR ');
  return all(`SELECT e.id, e.at, coalesce(p.name, e.actor) AS actor_name, e.via, e.object, e.record, e.kind, e.field, e.old_value, e.new_value
    FROM events e LEFT JOIN people p ON p.email = e.actor WHERE ${where} ORDER BY e.id DESC LIMIT ?`, ...pairs.flat(), limit);
}

module.exports = { add, list };
