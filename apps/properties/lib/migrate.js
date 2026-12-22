'use strict';
/**
 * Schema versions (PRAGMA user_version). Guards, the view and the unique indexes are dropped and made anew at every start,
 * so a changed rule reaches an existing database; columns of existing tables come from the step list.
 */
const add = (db, table, column, type) => {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type}`);
};

/** Version 1 are the tables of the first build. Append only. */
const STEPS = [
  { to: 2, run: (db) => {
    add(db, 'utility_statement', 'revision', 'INTEGER NOT NULL DEFAULT 1');
    add(db, 'utility_statement', 'corrects', 'INTEGER REFERENCES "utility_statement"(id)');
    add(db, 'utility_statement', 'heating_method', 'TEXT');
    add(db, 'utility_statement', 'heating_override_co2_deducted', 'INTEGER');
    add(db, 'utility_statement', 'tenant_names', 'TEXT');
    add(db, 'utility_statement', 'address', 'TEXT');
    add(db, 'utility_line', 'way', 'TEXT');
    add(db, 'cost_item', 'heating_part_cents', 'INTEGER');
  } },
  { to: 3, run: (db) => add(db, 'utility_statement', 'cancel_reason', 'TEXT') },
];
const LATEST = STEPS[STEPS.length - 1].to;

function migrate(db, schemaSql) {
  const existing = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'unit'").get();
  const from = Math.max(db.prepare('PRAGMA user_version').get().user_version, 1);
  db.exec('BEGIN IMMEDIATE');
  try {
    const derived = db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view') OR (type = 'index' AND name LIKE 'ux!_%' ESCAPE '!')").all();
    for (const d of derived) db.exec(`DROP ${d.type.toUpperCase()} "${d.name}"`);
    if (existing) for (const step of STEPS) if (step.to > from) step.run(db);
    db.exec(schemaSql);
    db.exec(`PRAGMA user_version = ${Math.max(from, LATEST)}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { migrate };
