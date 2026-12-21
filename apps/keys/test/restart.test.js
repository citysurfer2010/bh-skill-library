'use strict';
/**
 * Restart: the app survives a restart via scripts/app.sh, start is idempotent, data is preserved.
 * Own port and own DATA_DIR, so the running app and the test instance stay untouched.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { APP, tmpDir, entry } = require('./helpers');

const PORT = parseInt(process.env.PORT || '3305', 10) + 1;
const DATA_DIR = tmpDir();
const env = { ...process.env, PORT: String(PORT), DATA_DIR, HOST: '127.0.0.1', TRUST_PROXY_AUTH: '1' };
const script = (cmd) => execFileSync('bash', [path.join(APP, 'scripts', 'app.sh'), cmd], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 40_000 }).toString();
const url = (p) => `http://127.0.0.1:${PORT}${p}`;
// After a restart the client may still have a dead keep-alive connection in its pool.
async function fetchFresh(u, opts) {
  for (let i = 0; ; i++) {
    try { return await fetch(u, opts); } catch (e) { if (i >= 3) throw e; }
  }
}
const pid = () => fs.readFileSync(path.join(DATA_DIR, 'app.pid'), 'utf8').trim();

after(() => { script('stop'); });

test('start: /health antwortet', async () => {
  script('start');
  const res = await fetch(url('/health'));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).skill, 'keys');
});

test('start ist idempotent: gleicher Prozess bleibt', () => {
  const before = pid();
  assert.match(script('start'), /läuft bereits/);
  assert.equal(pid(), before);
});

test('restart: neuer Prozess, Eintrag und Passwort aus der Datenbank bleiben lesbar', async () => {
  const headers = { 'content-type': 'application/json', 'x-user-email': 'neustart@beispiel.de' };
  const created = await (await fetch(url('/api/portals'), { method: 'POST', headers, body: JSON.stringify(entry()) })).json();
  const before = pid();
  script('restart');
  assert.notEqual(pid(), before);
  const res = await fetchFresh(url(`/api/portals/${created.id}/reveal`), { method: 'POST', headers, body: JSON.stringify({ field: 'password' }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).value, entry().password);
  assert.ok(!fs.readFileSync(path.join(DATA_DIR, 'app.log'), 'utf8').includes(entry().password));
});

test('stop: Port ist frei', async () => {
  script('stop');
  await assert.rejects(fetchFresh(url('/health')));
});
