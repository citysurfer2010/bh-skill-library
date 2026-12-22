'use strict';
/** The addresses of the statement dialog: served to admins only, like the record and the files behind them. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');

const admin = { as: 'erika@beispiel.de', role: 'admin' };
const user = { as: 'u@beispiel.de', role: 'user' };
let t;
before(async () => { require('./seed')({ email: admin.as }); t = await startApp(); });
after(() => t.close());

const ADDRESSES = ['/statements/NK-0001', '/statements/RA-0001/2025'];
const DATA = ['/api/records/utility_statement/NK-0001', '/api/agreements/RA-0001/preview?year=2025', '/api/statements/NK-0001/letter', '/api/statements/NK-0001/letter.pdf', '/api/statements/NK-0001/letter-preview.pdf', '/api/statements/NK-0001/letter-check'];

test('feste Adressen: die Seite kommt für Admins, sonst 401 und 403, auch für die Daten dahinter', async () => {
  for (const url of ADDRESSES) {
    const page = await t.call(url, admin);
    assert.equal(page.status, 200, url);
    assert.match(await page.text(), /home-page\.js/);
    assert.equal((await t.call(url)).status, 401, url);
    assert.equal((await t.call(url, user)).status, 403, url);
  }
  for (const url of DATA) {
    assert.equal((await t.call(url)).status, 401, url);
    assert.equal((await t.call(url, user)).status, 403, url);
  }
});

test('unbekannte Nummern: die Seite kommt und die Daten sagen 404; anderes unter /nk gibt es nicht', async () => {
  assert.equal((await t.call('/statements/NK-9999', admin)).status, 200);
  assert.equal((await t.call('/api/records/utility_statement/NK-9999', admin)).status, 404);
  assert.equal((await t.call('/api/agreements/RA-9999/preview?year=2025', admin)).status, 404);
  assert.equal((await t.call('/statements', admin)).status, 200, 'the list');
  assert.equal((await t.call('/nk', admin)).status, 404);
  assert.equal((await t.call('/statements/RA-0001/2025/x', admin)).status, 404);
});
