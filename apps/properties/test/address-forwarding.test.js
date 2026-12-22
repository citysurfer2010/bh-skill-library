'use strict';
/** Shared links of earlier versions: every short path leads on for good to the written-out one, for admins only. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');
const paths = require('../public/components/prop-paths');

const admin = { as: 'erika@beispiel.de', role: 'admin' };
const user = { as: 'u@beispiel.de', role: 'user' };
let t;
before(async () => { require('./seed')({ email: admin.as }); t = await startApp(); });
after(() => t.close());

/** every short path of an earlier version → where it leads */
const OLD = [
  ['/u/U-0001', '/properties/units/U-0001'],
  ['/p/B-0001', '/properties/buildings/B-0001'],
  ['/p/P-0001', '/properties/properties/P-0001'],
  ['/ra/RA-0001', '/properties/agreements/RA-0001'],
  ['/kt/KT-0001', '/properties/deposits/KT-0001'],
  ['/sc/SC-0001', '/properties/contracts/SC-0001'],
  ['/ba/BA-0001', '/properties/accounts/BA-0001'],
  ['/z/Z-0001', '/properties/meters/Z-0001'],
  ['/nk/NK-0001', '/properties/statements/NK-0001'],
  ['/nk/RA-0001/2025', '/properties/statements/RA-0001/2025'],
];

for (const [from, to] of OLD) {
  test(`${from} leitet dauerhaft nach ${to}, der Suchteil bleibt; nur für Admins`, async () => {
    for (const query of ['', '?tab=costs&year=2025', '?q=a%20b&x=%2F']) {
      const answer = await t.call(`${from}${query}`, admin);
      assert.equal(answer.status, 301, query);
      assert.equal(answer.headers.get('location'), `${to}${query}`);
    }
    assert.equal((await t.call(from)).status, 401);
    assert.equal((await t.call(from, user)).status, 403);
    // the proxy strips the prefix before the app sees it
    const page = await t.call(to.slice(paths.BASE.length), admin);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /home-page\.js/);
  });
}

test('jeder kurze Pfad ist abgedeckt, und jede Art hat eine ausgeschriebene Adresse', () => {
  assert.deepEqual([...new Set(OLD.map(([from]) => from.split('/')[1]))].sort(), Object.keys(paths.EARLIER).sort());
  assert.equal(paths.statement('NK-0002'), '/properties/statements/NK-0002');
  assert.equal(paths.statement('RA-0002', 2025), '/properties/statements/RA-0002/2025');
});
