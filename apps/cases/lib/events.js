'use strict';
/** The history of a case: who, when, what (old → new) and comments. Only appended, never changed. */
const { getDb, nowIso } = require('./db');

function add(caseId, actor, e) {
  getDb().prepare('INSERT INTO case_events (case_id, at, actor, via, kind, field, old_value, new_value, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(caseId, nowIso(), actor.email, actor.via || 'web', e.kind, e.field || '', String(e.old ?? '').slice(0, 500), String(e.new ?? '').slice(0, 500), String(e.text || '').slice(0, 4000));
}
const list = (caseId) => getDb().prepare('SELECT e.at, e.actor, coalesce(p.name, e.actor) AS actor_name, e.via, e.kind, e.field, e.old_value, e.new_value, e.text FROM case_events e LEFT JOIN people p ON p.email = e.actor WHERE e.case_id = ? ORDER BY e.id').all(caseId).map((r) => ({ ...r }));

module.exports = { add, list };
