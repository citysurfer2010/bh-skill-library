'use strict';
/**
 * Schema versions (PRAGMA user_version). Guards, the view and the unique indexes are dropped and made anew at every start,
 * so a changed rule reaches an existing database; columns of existing tables come from the step list.
 */
const { OBJECTS } = require('./model');
const { tableSql } = require('./model/schema-sql');

const add = (db, table, column, type) => {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type}`);
};
const columnsOf = (db, table) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name);

const hasTerm = (kinds) => `EXISTS (SELECT 1 FROM term t WHERE t.agreement = agreement.id AND t.kind IN (${kinds}) AND t.archived_at IS NULL)`;
/** How existing rows get their value in a column they did not have. */
/** The first day something is known of an account: its first assignment, else the day it was entered; never after its end. */
const FIRST_KNOWN = `coalesce((SELECT min(z.valid_from) FROM account_assignment z WHERE z.bank_account = bank_account.id), substr(bank_account.created_at, 1, 10))`;
const FILL = {
  bank_account: {
    valid_from: () => FIRST_KNOWN,
    valid_from_estimated: (old) => (old.includes('valid_from') ? 'CASE WHEN bank_account.valid_from IS NULL THEN 1 END' : '1'),
  },
  agreement: {
    // a flat fee and no advance is a flat rate; anything else was settled so far
    utility_arrangement: `CASE WHEN ${hasTerm("'flat_fee'")} AND NOT ${hasTerm("'service_advance', 'heating_advance'")} THEN 'flat_rate' ELSE 'prepayment' END`,
    // only an advance for heating says how heating is settled; else it stays open and blocks until somebody enters it
    heating_arrangement: `CASE WHEN ${hasTerm("'heating_advance'")} THEN 'prepayment' END`,
  },
};
/** Columns that lost some of their values. */
const MAP = {
  bank_account: { valid_from: `coalesce(bank_account.valid_from, min(${FIRST_KNOWN}, coalesce(bank_account.valid_to, '9999-12-31')))` },
  // let and vacant are computed now
  unit: { usage: "CASE usage WHEN 'own_use' THEN 'own_use' END" },
};

/**
 * Brings a table to the definition of a new database (columns, checks, references): made anew, filled with what the old one
 * had under the same name, renamed. Fields that are gone are left behind.
 */
function rebuild(db, o) {
  const old = columnsOf(db, o.key);
  if (!old.length) return;
  const next = `${o.key}__new`;
  db.exec(tableSql(o, next));
  const columns = columnsOf(db, next).filter((c) => old.includes(c) || FILL[o.key]?.[c]);
  const filled = (c) => (typeof FILL[o.key][c] === 'function' ? FILL[o.key][c](old) : FILL[o.key][c]);
  const value = (c) => (old.includes(c) ? MAP[o.key]?.[c] : filled(c)) || `"${c}"`;
  const sequence = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(o.key)?.seq;
  db.exec(`INSERT INTO "${next}" (${columns.map((c) => `"${c}"`).join(', ')}) SELECT ${columns.map(value).join(', ')} FROM "${o.key}" AS "${o.key}"`);
  db.exec(`DROP TABLE "${o.key}"`);
  db.exec(`ALTER TABLE "${next}" RENAME TO "${o.key}"`);
  if (sequence) {
    db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(o.key);
    db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(o.key, sequence);
  }
}

/**
 * 26.12.2 replaces the deposit fields of the agreement by the deposit object and does not carry old entries over:
 * with any of them the start stops before anything is changed.
 */
const OLD_DEPOSIT = ['deposit_cents', 'deposit_kind', 'deposit_received_on', 'deposit_returned_on'];
const hasOldDeposit = (db) => !!db.prepare("SELECT 1 FROM pragma_table_info('agreement') WHERE name = 'deposit_cents'").get();
function refuseOldDeposits(db) {
  if (!hasOldDeposit(db)) return;
  const filled = db.prepare(`SELECT number FROM agreement WHERE coalesce(${OLD_DEPOSIT.join(', ')}) IS NOT NULL ORDER BY id`).all();
  if (filled.length) {
    throw new Error(`Start abgebrochen: ${filled.length} Mietverhältnisse haben Kautionsangaben der alten Form (${filled.slice(0, 10).map((a) => a.number).join(', ')}). `
      + 'Version 26.12.2 übernimmt sie nicht; es wurde nichts geändert. Die Angaben mit der bisherigen Version notieren und leeren, dann neu starten.');
  }
}
/** Kinds of entries that 26.12.2 no longer knows; nothing of them is dropped silently. */
const REMOVED = [
  ['property_role', "role = 'supplier'", 'die Rolle Versorger (steht im Vertrag)'],
  ['agreement_party', "role = 'guarantor'", 'die Rolle Bürge (steht an der Kaution)'],
  ['link', "kind = 'contact'", 'Verweise auf Kontakte (Kontakte sind Rollen oder Vertragsparteien)'],
];
function refuseRemoved(db, removed) {
  for (const [table, where, what] of removed) {
    const have = columnsOf(db, table).map((c) => c.name || c);
    if (!have.length || !have.includes(where.split(' ')[0])) continue;
    const filled = db.prepare(`SELECT number FROM ${table} WHERE ${where} ORDER BY id`).all();
    if (filled.length) throw new Error(`Start abgebrochen: Version 26.12.2 kennt ${what} nicht mehr (${filled.slice(0, 10).map((r) => r.number).join(', ')}); es wurde nichts geändert.`);
  }
}

/** Accounts and their assignments lose two purposes and one kind; a person has to change entries with them first. */
const REMOVED_MONEY = [
  ['account_assignment', "purpose IN ('house_money', 'weg_reserve')", 'die Kontozwecke Hausgeld und Rücklage der WEG (dafür Zahl- und Empfängerkonto am Hausgeld)'],
  ['bank_account', "kind = 'reserve'", 'die Kontoart Rücklage (Konto der WEG wählen)'],
];
/** Master rows that no entry may use any more. */
const GONE = { roles: ['supplier', 'guarantor'], account_purposes: ['house_money', 'weg_reserve'] };

/** To the definition of a new database, for every table that is there. */
function rebuildAll(db) {
  for (const o of Object.values(OBJECTS)) rebuild(db, o);
  for (const [table, keys] of Object.entries(GONE)) if (columnsOf(db, table).length) db.exec(`DELETE FROM ${table} WHERE key IN (${keys.map((k) => `'${k}'`).join(', ')})`);
}

/** Version 1 are the tables of the first build. Append only. */
/**
 * Version 5: house money becomes a contract per unit that the versions hang on; how and from which account it is paid moves from the
 * versions to the contract (the latest entry that says so). Accounts get a start date; where none is known, the first day something
 * is known of them counts, marked as estimated.
 */
function toFive(db) {
  const had = columnsOf(db, 'charge').includes('pay_account');
  const paid = had ? db.prepare('SELECT unit, payment_method, pay_account FROM charge ORDER BY (archived_at IS NULL), valid_from, id').all() : [];
  rebuildAll(db);
  if (!columnsOf(db, 'charge').length) return;
  // a unit with nothing but archived versions gets an archived contract
  const units = db.prepare(`SELECT c.unit, p.weg_name, max(c.archived_at IS NULL) AS live, max(c.archived_at) AS archived FROM charge c JOIN unit u ON u.id = c.unit JOIN building b ON b.id = u.building
    JOIN property p ON p.id = b.property WHERE c.contract IS NULL GROUP BY c.unit ORDER BY c.unit`).all();
  const at = new Date().toISOString();
  db.exec("INSERT OR IGNORE INTO contract_types (key, label) VALUES ('service', 'Dienstleistungsvertrag')");
  const add = db.prepare(`INSERT INTO contract (unit, type, subtype, title, provider_label, payment_method, pay_account, archived_at, version, created_by, created_at, updated_by, updated_at)
    VALUES (?, 'service', 'house_money', 'Hausgeld', ?, ?, ?, ?, 1, 'migration', ?, 'migration', ?)`);
  for (const { unit, weg_name, live, archived } of units) {
    const last = (key) => paid.filter((r) => r.unit === unit && r[key] !== null).at(-1)?.[key] ?? null;
    const id = Number(add.run(unit, weg_name, last('payment_method'), last('pay_account'), live ? null : archived, at, at).lastInsertRowid);
    db.prepare('UPDATE contract SET number = ? WHERE id = ?').run(`SC-${String(id).padStart(4, '0')}`, id);
    db.prepare('UPDATE charge SET contract = ? WHERE unit = ?').run(id, unit);
  }
}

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
  { to: 4, check: (db) => { refuseOldDeposits(db); refuseRemoved(db, REMOVED); }, run: rebuildAll },
  // costs, contracts and accounts; contract.allocatable is left behind, nothing ever read it
  { to: 5, check: (db) => refuseRemoved(db, REMOVED_MONEY), run: toFive },
  // chosen heating source, reason of a release without costs, done mark of a retroactive difference, clause note of a repair
  { to: 6, run: (db) => { for (const key of ['utility_statement', 'charge', 'repair_decision']) rebuild(db, OBJECTS[key]); } },
  // the wording of the owners' statement per item
  { to: 7, run: (db) => { if (!columnsOf(db, 'cost_item').includes('title')) add(db, 'cost_item', 'title', 'TEXT'); } },
  // what was read from the owners' statement beside what a person made of it
  { to: 8, run: (db) => { for (const [table, name, type] of [['cost_item', 'paper_title', 'TEXT'], ['cost_item', 'paper_cents', 'INTEGER'], ['cost_statement', 'paper_sum_cents', 'INTEGER'], ['cost_statement', 'paper_note', 'TEXT']]) if (!columnsOf(db, table).includes(name)) add(db, table, name, type); } },
  // free words on how the statement reached the tenant
  { to: 9, run: (db) => add(db, 'utility_statement', 'delivery_note', 'TEXT') },
];
const LATEST = STEPS[STEPS.length - 1].to;

function migrate(db, schemaSql) {
  const existing = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'unit'").get();
  const from = Math.max(db.prepare('PRAGMA user_version').get().user_version, 1);
  // tables are made anew under their name: references are checked once at the end instead
  const enforced = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const due = existing ? STEPS.filter((step) => step.to > from) : [];
    for (const step of due) step.check?.(db);
    const derived = db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view') OR (type = 'index' AND name LIKE 'ux!_%' ESCAPE '!')").all();
    for (const d of derived) db.exec(`DROP ${d.type.toUpperCase()} "${d.name}"`);
    for (const step of due) step.run(db);
    db.exec(schemaSql);
    if (due.length && db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Start abgebrochen: Verweise passen nach dem Umstieg nicht; es wurde nichts geändert.');
    db.exec(`PRAGMA user_version = ${Math.max(from, LATEST)}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec(`PRAGMA foreign_keys = ${enforced ? 'ON' : 'OFF'}`); }
}

module.exports = { migrate };
