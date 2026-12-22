'use strict';
/** Review findings about the start of the app: schema steps for an old database (B1) and the ports of the neighbour apps. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { tmpDir } = require('./helpers');

test('B1 an old database gets the new columns, indexes and triggers at start', () => {
  const file = path.join(process.env.DATA_DIR, 'properties.db');
  const old = new DatabaseSync(file);
  old.exec(fs.readFileSync(path.join(__dirname, 'fixtures', 'schema-v1.sql'), 'utf8'));
  old.close();
  const { all, closeDb } = require('../lib/db');
  const columns = (t) => all(`SELECT name FROM pragma_table_info('${t}')`).map((c) => c.name);
  for (const [table, name] of [['utility_statement', 'revision'], ['utility_statement', 'heating_method'], ['utility_line', 'way'], ['cost_item', 'heating_part_cents'], ['utility_statement', 'cancel_reason']]) assert.ok(columns(table).includes(name), `${table}.${name}`);
  assert.ok(all('PRAGMA user_version')[0].user_version >= 3);
  const sql = (name) => all('SELECT sql FROM sqlite_master WHERE name = ?', name)[0]?.sql || '';
  assert.match(sql('ux_unit_0'), /archived_at IS NULL/);
  assert.match(sql('unit_taken_insert'), /OCCUPIED/);
  assert.doesNotMatch(sql('occupancy'), /stale view/);
  closeDb();
});

test('neighbour apps are found by their app.json, the environment wins', () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, 'properties', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'cases'));
  fs.writeFileSync(path.join(root, 'cases', 'app.json'), JSON.stringify({ slug: 'cases', port: 3307 }));
  const { urlOf } = require('../lib/apps');
  const env = { DATA_DIR: path.join(root, 'properties', 'data') };
  assert.equal(urlOf('cases', env), 'http://127.0.0.1:3307');
  assert.equal(urlOf('cases', { ...env, BH_CASES_URL: 'http://example:1' }), 'http://example:1');
  assert.equal(urlOf('finance', env), 'http://127.0.0.1:3302');
  fs.rmSync(path.join(root, 'cases', 'app.json'));
  assert.equal(urlOf('cases', env), null);
});
