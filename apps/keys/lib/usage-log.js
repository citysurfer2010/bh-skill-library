'use strict';
/** Who used which entry, when, what for, with which result. Only fixed action/result/code words and a short purpose. */
const { getDb, nowIso } = require('./db');

const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

/** entry = { id, owner, name } */
function add(entry, { actor, purpose = '', action, result, code }) {
  return Number(getDb().prepare('INSERT INTO usage_log (at, owner, portal_id, portal_name, actor, purpose, action, result, code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(nowIso(), entry.owner, entry.id, entry.name, text(actor, 200), text(purpose, 200), action, result, code).lastInsertRowid);
}

/** The line written before a sign-in gets its result; after a restart it stays "open". */
const finish = (id, result, code) => getDb().prepare('UPDATE usage_log SET result = ?, code = ? WHERE id = ?').run(result, code, id);

const list = (owner, limit = 200) => getDb().prepare(
  'SELECT at, portal_id, portal_name, actor, purpose, action, result, code FROM usage_log WHERE owner = ? ORDER BY id DESC LIMIT ?').all(owner, limit);

module.exports = { add, finish, list, text };
