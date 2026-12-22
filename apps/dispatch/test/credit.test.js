'use strict';
/** The postage credit: enough, not enough, unknown; the link to the provider. Fakes only. */
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, setup, teardown, web, make, reset } = require('./fixture');

before(async () => { await setup(); await make({ amount_cents: 40000 }); await make({ amount_cents: 40000 }); await make({ amount_cents: 100 }); });
after(teardown); beforeEach(reset);
const credit = async () => (await web('/api/credit')).data;

test('reicht: Stand mit Zeit, Bedarf aller geplanten Briefe, nichts fehlt', async () => {
  const c = await credit();
  assert.deepEqual([c.balance_cents, c.letters, c.need_cents, c.missing_cents], [10000, 2, 662, 0]);
  assert.ok(Math.abs(Date.now() - Date.parse(c.at)) < 10_000);
});

test('reicht nicht: der fehlende Betrag', async () => {
  fx.balance = 1;
  assert.equal((await credit()).missing_cents, 562);
});

test('nicht abrufbar: kein Betrag, kein Stand, auch nicht der von eben', async () => {
  await credit();
  fx.fail.letterxpress_balance = new Error('weg');
  const c = await credit();
  assert.deepEqual([c.balance_cents, c.at, c.missing_cents], [null, null, null]);
});

test('Seite „Guthaben aufladen“: eigene Adresse, Link zum Anbieter in neuem Tab, keine Zugangsdaten', async () => {
  assert.equal((await web('/credit')).status, 200);
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'components', 'dispatch-credit.js'), 'utf8');
  assert.match(src, /TOP_UP = 'https:\/\/www\.letterxpress\.de\/anmelden'/);
  assert.match(src, /data-top-up href="\$\{TOP_UP\}" target="_blank" rel="noopener"/);
});
