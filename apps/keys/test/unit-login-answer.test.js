'use strict';
/** What travels beside the state: additional addresses (and the host the browser reports) and the session. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { calls, printed, start, stop, says, call, make, change, login, one, later, lastLog, open, entry, me } = require('./login-stand-in');

before(start);
after(stop);

test('Sitzung geht nur an die aufrufende App, nie ins Protokoll oder die Datenbank, nie mit Passwort darin', async () => {
  const p = await make({ username: 'sitzung' });
  says({ state: 'logged_in', sent: true, session: 'sitzung-abc-123' });
  assert.deepEqual(await (await login(p.id)).json(), { state: 'logged_in', session: 'sitzung-abc-123' });
  const { getDb } = require('../lib/db');
  const stored = JSON.stringify(['portals', 'usage_log', 'login_locks', 'login_sent'].map((n) => getDb().prepare(`SELECT * FROM ${n}`).all()));
  assert.ok(!stored.includes('sitzung-abc-123') && !printed.join('\n').includes('sitzung-abc-123'));
  later();
  says({ state: 'logged_in', sent: true, session: { token: entry().password } });
  assert.deepEqual(await (await login(p.id)).json(), { state: 'logged_in' });
});

test('weitere Adressen gehen versiegelt mit; ein gemeldeter Host gilt erst nach dem Klick', async () => {
  const p = await make({ username: 'adressen', origins: ['https://konto.beispiel.de/', 'https://portal.beispiel.de'] });
  assert.deepEqual(p.origins, ['https://konto.beispiel.de']);
  says({ state: 'failed', reason: 'origin_mismatch', sent: false, blockedHost: 'login.beispiel.de' });
  assert.deepEqual(await (await login(p.id)).json(), { state: 'failed' });
  assert.deepEqual(open(calls.at(-1).args.sealed).origins, ['https://konto.beispiel.de']);
  assert.deepEqual([(await one(p.id)).pending_host, (await one(p.id)).origins.length], ['login.beispiel.de', 1]);
  const allow = (host) => call(`/api/portals/${p.id}/allow-host`, { method: 'POST', as: me, body: { host } });
  assert.equal((await allow('boese.beispiel.de')).status, 409);
  const done = await (await allow('login.beispiel.de')).json();
  assert.deepEqual([done.pending_host, done.origins], ['', ['https://konto.beispiel.de', 'https://login.beispiel.de']]);
  assert.deepEqual([(await lastLog()).action, (await lastLog()).purpose], ['allow_host', 'login.beispiel.de']);
  for (const blockedHost of ['http://unsicher.beispiel.de', 'https://x.beispiel.de/pfad', 'ohnepunkt', 42]) {
    says({ state: 'failed', reason: 'origin_mismatch', sent: false, blockedHost });
    await login(p.id);
    assert.equal((await one(p.id)).pending_host, '', String(blockedHost));
  }
  for (const origins of [['http://a.beispiel.de'], ['https://a.beispiel.de/pfad'], ['https://u:p@a.beispiel.de'], 'x', Array(11).fill('https://a.beispiel.de')]) {
    assert.equal((await change(p.id, { username: 'adressen', origins })).status, 400);
  }
});
