'use strict';
/** A database of 26.12.1 ends up like a new one, and what was released stays byte for byte. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { tmpDir } = require('./helpers');

const dir = tmpDir();
process.env.DATA_DIR = dir;
const file = require('../lib/config').DB_PATH;

const old = new DatabaseSync(file);
old.exec(fs.readFileSync(path.join(__dirname, 'fixtures', 'schema-v3.sql'), 'utf8'));
const rowsOf = (conn, table) => conn.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map((r) => ({ ...r }));
/** The deposit fields of 26.12.1 had entries: the start has to stop. */
const filled = rowsOf(old, 'agreement').filter((r) => r.deposit_cents !== null);
assert.ok(filled.length, 'the fixture has an old deposit entry');
const before = { statements: rowsOf(old, 'utility_statement'), lines: rowsOf(old, 'utility_line') };
old.close();

const db = require('../lib/db');
const { migrate } = require('../lib/migrate');
const { schema } = require('../lib/model/schema-sql');
const utility = require('../lib/utility');
after(() => db.closeDb());

/** Every CHECK(...) of a table definition, however the table came to be. */
function checks(sql) {
  const out = [];
  for (let at = sql.indexOf('CHECK ('); at >= 0; at = sql.indexOf('CHECK (', at + 1)) {
    let depth = 0; let end = at + 6;
    do { if (sql[end] === '(') depth += 1; if (sql[end] === ')') depth -= 1; end += 1; } while (depth);
    out.push(sql.slice(at, end));
  }
  return out.sort();
}

function shape(conn) {
  const out = {};
  const plain = (rows, keys) => rows.map((r) => keys.map((k) => r[k]).join('|')).sort();
  for (const m of conn.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!'").all()) {
    if (m.type === 'table') {
      out[`table ${m.name}`] = {
        columns: plain(conn.prepare(`PRAGMA table_info("${m.name}")`).all(), ['name', 'type', 'notnull', 'dflt_value', 'pk']),
        keys: plain(conn.prepare(`PRAGMA foreign_key_list("${m.name}")`).all(), ['from', 'table', 'to']),
        checks: checks(m.sql),
      };
    } else out[`${m.type} ${m.name}`] = m.sql.replace(/\s+/g, ' ');
  }
  return out;
}

const snapshot = () => {
  const conn = new DatabaseSync(file);
  const out = { version: conn.prepare('PRAGMA user_version').get().user_version, schema: conn.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all().map((r) => ({ ...r })), agreements: rowsOf(conn, 'agreement') };
  conn.close();
  return out;
};
const alter = (sql) => { const conn = new DatabaseSync(file); conn.exec(sql); conn.close(); };
const FIELDS = ['deposit_cents = 1', "deposit_kind = 'none'", "deposit_received_on = '2024-01-02'", "deposit_returned_on = '2024-01-02'"];

test('with any old deposit entry the start stops before anything is changed', () => {
  const clear = 'UPDATE agreement SET deposit_cents = NULL, deposit_kind = NULL, deposit_received_on = NULL, deposit_returned_on = NULL';
  for (const entry of FIELDS) {
    alter(`${clear}; UPDATE agreement SET ${entry}`);
    const was = snapshot();
    assert.throws(() => db.getDb(), /Start abgebrochen.*RA-0001.*nichts geändert/, entry);
    assert.throws(() => db.getDb(), /Start abgebrochen/, 'no half open database is kept');
    assert.deepEqual(snapshot(), was, entry);
  }
  // none left: the upgrade runs, which the tests below look at
  alter(clear);
});

test('with an entry of a kind that no longer exists the start stops as well', () => {
  const who = "'x', '2025-01-01', 'x', '2025-01-01'";
  const columns = 'created_by, created_at, updated_by, updated_at';
  const cases = [
    [`INSERT INTO property_role (number, building, role, contact_ref, ${columns}) VALUES ('PR-9999', 1, 'supplier', 'C000001', ${who})`, "DELETE FROM property_role WHERE number = 'PR-9999'", /PR-9999/],
    [`INSERT INTO agreement_party (number, agreement, role, contact_ref, ${columns}) VALUES ('AP-9999', 1, 'guarantor', 'C000002', ${who})`, "DELETE FROM agreement_party WHERE number = 'AP-9999'", /AP-9999/],
    [`INSERT INTO link (number, unit, kind, ref, ${columns}) VALUES ('LK-9999', 1, 'contact', 'C000003', ${who})`, "DELETE FROM link WHERE number = 'LK-9999'", /LK-9999/],
  ];
  for (const [add, remove, named] of cases) {
    alter(add);
    const was = snapshot();
    assert.throws(() => db.getDb(), named);
    assert.deepEqual(snapshot(), was);
    alter(remove);
  }
});

test('a database of user_version 3 gets the same columns, checks, indexes and triggers as a new one', () => {
  const upgraded = shape(db.getDb());
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh, schema());
  const wanted = shape(fresh);
  assert.deepEqual(Object.keys(upgraded).sort(), Object.keys(wanted).sort());
  for (const name of Object.keys(wanted)) assert.deepEqual(upgraded[name], wanted[name], name);
  assert.equal(db.one('PRAGMA user_version').user_version, fresh.prepare('PRAGMA user_version').get().user_version);
  assert.ok(db.one('PRAGMA user_version').user_version >= 4);
  assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
});

test('released statements and their lines are unchanged', () => {
  // columns that are new since then are empty; every old one holds what it held
  const old = (rows, was) => rows.map((r, i) => Object.fromEntries(Object.keys(was[i]).map((k) => [k, r[k]])));
  assert.deepEqual(old(rowsOf(db.getDb(), 'utility_statement'), before.statements), before.statements);
  assert.deepEqual(old(rowsOf(db.getDb(), 'utility_line'), before.lines), before.lines);
  const p = utility.preview('RA-0001', { year: 2025 });
  assert.equal(p.released, true);
  assert.equal(p.result_cents, before.statements[0].result_cents);
  assert.equal(p.lines.length, before.lines.length);
});

test('without old entries the deposit fields are gone and no deposit is made up', () => {
  assert.equal(db.all("SELECT name FROM pragma_table_info('agreement') WHERE name LIKE 'deposit%'").length, 0);
  assert.equal(db.one('SELECT count(*) AS n FROM deposit').n, 0);
  assert.equal(db.one("SELECT count(*) AS n FROM pragma_table_info('contract') WHERE name = 'terminated_on'").n, 1);
});

test('existing entries keep their meaning: arrangement from the positions, rented and vacant become computed', () => {
  assert.deepEqual(db.all('SELECT DISTINCT utility_arrangement AS a FROM agreement'), [{ a: 'prepayment' }]);
  assert.equal(db.one("SELECT count(*) AS n FROM unit WHERE usage IN ('rented', 'vacant')").n, 0);
  assert.equal(db.one("SELECT count(*) AS n FROM roles WHERE key IN ('supplier', 'guarantor')").n, 0);
  assert.equal(db.one('PRAGMA foreign_keys').foreign_keys, 1);
});

test('the upgraded database keeps the new rules', () => {
  const bad = (sql) => assert.throws(() => db.run(sql), /CHECK constraint|BELONGS/);
  bad("UPDATE bank_account SET bic = 'kurz'");
  bad("UPDATE bank_account SET valid_from = '2025-02-01', valid_to = '2025-01-01'");
  bad('UPDATE unit SET belongs_to = id');
  bad("UPDATE unit SET usage = 'rented'");
  bad("UPDATE unit SET legal_form = 'none' WHERE kind = 'flat'");
  bad("UPDATE agreement SET utility_arrangement = 'x'");
  bad("UPDATE contract SET payment_method = 'bargeld'");
});
