'use strict';
/** A database before the cost fields ends up like a new one: house money becomes a contract, accounts get a start date. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const file = require('../lib/config').DB_PATH;
const alter = (sql) => { const conn = new DatabaseSync(file); conn.exec(sql); conn.close(); };
const rows = (sql) => { const conn = new DatabaseSync(file); const out = conn.prepare(sql).all().map((r) => ({ ...r })); conn.close(); return out; };
alter(fs.readFileSync(path.join(__dirname, 'fixtures', 'schema-v4.sql'), 'utf8'));
alter("UPDATE charge SET payment_method = 'transfer', pay_account = 1 WHERE id = 2");
const lines = rows('SELECT * FROM utility_line ORDER BY id');

const db = require('../lib/db');
after(() => db.closeDb());

test('removed purposes and the reserve kind stop the start and change nothing', () => {
  for (const [set, clear] of [["UPDATE bank_account SET kind = 'reserve' WHERE id = 1", 'UPDATE bank_account SET kind = NULL WHERE id = 1'],
    ["INSERT INTO account_assignment (number, bank_account, unit, purpose, created_by, created_at, updated_by, updated_at) VALUES ('BZ-0099', 1, 1, 'house_money', 'x', 'x', 'x', 'x')", "DELETE FROM account_assignment WHERE number = 'BZ-0099'"]]) {
    alter(set);
    assert.throws(() => db.getDb(), /Start abgebrochen.*nichts geändert/);
    assert.equal(rows('PRAGMA user_version')[0].user_version, 4);
    alter(clear);
  }
});

test('house money hangs on a contract of its unit, which says how it is paid', () => {
  assert.equal(db.one('PRAGMA user_version').user_version, 8);
  const [contract, ...more] = db.all("SELECT * FROM contract WHERE subtype = 'house_money'");
  assert.equal(more.length, 0);
  assert.deepEqual([contract.type, contract.unit, contract.title, contract.payment_method, contract.pay_account, contract.provider_label], ['service', 1, 'Hausgeld', 'transfer', 1, 'WEG Musterstraße 3a']);
  assert.deepEqual(db.all('SELECT DISTINCT contract FROM charge'), [{ contract: contract.id }]);
  assert.equal(db.all("SELECT name FROM pragma_table_info('charge') WHERE name IN ('payment_method', 'pay_account')").length, 0);
  assert.equal(db.all("SELECT name FROM pragma_table_info('contract') WHERE name = 'allocatable'").length, 0);
});

test('accounts without a start get the first known day, marked as estimated', () => {
  for (const a of db.all('SELECT * FROM bank_account')) assert.deepEqual([/^\d{4}-\d{2}-\d{2}$/.test(a.valid_from), a.valid_from_estimated], [true, 1], a.number);
});

test('released lines stay as they were', () => {
  const now = db.all('SELECT * FROM utility_line ORDER BY id');
  assert.deepEqual(now.map((r) => Object.fromEntries(Object.keys(lines[0]).map((k) => [k, r[k]]))), lines);
  assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
});
