'use strict';
/** A letter with „gültig bis“ goes out only until that day, neither by the click nor by a run that is already under way. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ME, setup, teardown, make, ready, run, get, sent, reset, web } = require('./fixture');
const rules = require('../lib/rules');

before(setup); after(teardown); beforeEach(reset);

test('abgelaufen: verständliche Ablehnung mit Verweis auf neue Freigabe, nichts geht raus', async () => {
  const s = await ready({ valid_until: '2020-01-31' });
  const r = await run([s]);
  assert.equal(r.status, 409);
  assert.match(JSON.stringify(r.data), /nur bis 31\.01\.2020 gültig.*neu freigeben/);
  assert.equal(sent('google_gmail_send').length, 0);
});

test('noch gültig: wird gesendet; der Tag selbst zählt mit; ohne Angabe wie bisher', async () => {
  const s = await ready({ valid_until: '2999-12-31' });
  assert.equal((await run([s])).status, 200);
  assert.equal((await get(s)).status, 'Versendet');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  assert.equal(rules.expired({ valid_until: today }), '');
  assert.equal(rules.expired({ valid_until: null }), '');
});

test('nur beim Anlegen: ungültiges Datum wird abgelehnt, ändern lässt es sich nicht', async () => {
  await assert.rejects(make({ valid_until: 'morgen' }), /valid_until/);
  const s = await make({ valid_until: '2020-01-31' });
  await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, valid_until: '2999-12-31' });
  assert.equal((await get(s)).valid_until, '2020-01-31');
});

test('läuft die Frist ab, während der Versand schon läuft, wird nicht gesendet', async () => {
  const s = await ready({ valid_until: '2999-12-31' });
  const all = require('../lib/shipments').load(s.number);
  const jobs = require('../lib/send').planDeliveries({ email: ME }, [{ all, pending: require('../lib/preview').plan(all, ['email']) }], ['email']);
  require('../lib/db').getDb().prepare("UPDATE shipments SET valid_until = '2020-01-31' WHERE number = ?").run(s.number);
  assert.deepEqual(await require('../lib/deliver').execute({ email: ME }, jobs), [s.number]);
  assert.equal(sent('google_gmail_send').length, 0);
});
