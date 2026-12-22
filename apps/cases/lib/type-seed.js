'use strict';
/** The start types (lib/type-data.js): inserted once when missing, older rows are raised once (lib/type-upgrade.js). Later changes in the settings stay. */
const data = require('./type-data');
const { upgrade } = require('./type-upgrade');

const PHASES = ['open', 'in_progress', 'waiting', 'done'];
const JSON_COLS = ['fields', 'statuses', 'checklist', 'documents', 'due_rule', 'subtypes', 'extra'];

function seed(conn) {
  const rows = data.rows();
  const cols = Object.keys(rows[0]);
  const add = conn.prepare(`INSERT OR IGNORE INTO case_types (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  for (const r of rows) add.run(...cols.map((c) => (JSON_COLS.includes(c) ? JSON.stringify(r[c]) : r[c])));
  upgrade(conn, rows);
}

module.exports = { seed, PHASES, JSON_COLS };
