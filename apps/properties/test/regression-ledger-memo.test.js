'use strict';
/** The remembered balance (lib/db.js memo) is never older than the data: own, foreign and taken back writes, and the day. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const x = require('./ledger-fixtures');
const { memo, tx, run, one, closeDb, DB_PATH } = require('../lib/db');
const { stateOf } = require('../lib/ledger-state');
const { book } = require('../lib/ledger-bookings');

before(x.startBank);
after(x.stopBank);
const rowOf = (t) => one('SELECT * FROM agreement WHERE number = ?', t.number);
const damage = (t) => book(t.number, { type: 'damage', date: '2025-03-10', due_on: '2025-03-24', amount_cents: 1000 }, x.me);

test('Saldo folgt eigenen und fremden Buchungen, auch in einer offenen und nach einer verworfenen Transaktion', () => {
  const t = x.tenancy(); x.sollstellung(t); const a = rowOf(t);
  const start = stateOf(a).balance;
  assert.equal(stateOf(a), stateOf(a), 'computed once while nothing is written');
  damage(t);
  assert.equal(stateOf(a).balance, start + 1000);
  const last = one('SELECT id FROM ledger_item WHERE agreement = ? ORDER BY id DESC LIMIT 1', a.id).id;
  assert.throws(() => tx(() => { damage(t); assert.equal(stateOf(a).balance, start + 2000); throw new Error('zurück'); }), /zurück/);
  assert.equal(stateOf(a).balance, start + 1000);
  assert.equal(one('SELECT MAX(id) AS id FROM ledger_item WHERE agreement = ?', a.id).id, last);
});

test('Merker: anderer Prozess, neuer Schlüssel und neue Verbindung rechnen neu', () => {
  let calls = 0;
  run('CREATE TABLE IF NOT EXISTS memo_probe (n INTEGER)');
  const count = memo((day) => { calls += 1; return `${day}:${one('SELECT COUNT(*) AS n FROM memo_probe').n}`; }, (day) => day);
  assert.equal(count('a'), 'a:0'); assert.equal(count('a'), 'a:0'); assert.equal(calls, 1);
  assert.equal(count('b'), 'b:0'); assert.equal(calls, 2);
  const other = new DatabaseSync(DB_PATH); other.exec('INSERT INTO memo_probe VALUES (1)'); other.close();
  assert.equal(count('a'), 'a:1');
  closeDb();
  assert.equal(count('a'), 'a:1'); assert.equal(calls, 4);
  run('DROP TABLE memo_probe');
});
