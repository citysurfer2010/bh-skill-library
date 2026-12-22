'use strict';
/** Smoke: every public endpoint of the running test instance responds as expected. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const PORT = parseInt(process.env.PORT || '3500', 10);
const get = (url, opts) => fetch(`http://127.0.0.1:${PORT}${url}`, opts);

before(async () => {
  await get('/health').catch(() => { throw new Error(`BH Immobilien läuft nicht auf Port ${PORT}. Tests über npm test starten.`); });
});

test('GET /health → 200 JSON', async () => {
  const data = await (await get('/health')).json();
  assert.equal(data.status, 'ok');
  assert.equal(data.skill, 'properties');
});

test('GET /api/me → 401 ohne Anmeldung', async () => { assert.equal((await get('/api/me')).status, 401); });

test('Stylesheets, Bündel und Build-Kennung laden ohne Anmeldung', async () => {
  const css = await (await get('/bh-styles.css')).text();
  for (const mark of ['--bh-primary', '.bh-btn', '.bhs-navbar']) assert.ok(css.includes(mark), mark);
  assert.match(await (await get('/app.css')).text(), /\.pr-box/);
  assert.match(await (await get('/app.js')).text(), /PropRecord/);
  assert.match(String((await (await get('/api/build-id')).json()).buildId), /^[a-z0-9]+$/);
  assert.match(await (await get('/build-version-check.js')).text(), /__buildCheckInstalled/);
});

test('/api/external → 401 ohne und mit falschem App-Schlüssel', async () => {
  assert.equal((await get('/api/external/overview')).status, 401);
  assert.equal((await get('/api/external/overview', { headers: { 'x-act-as-secret': 'x'.repeat(40), 'x-act-as-email': 'a@beispiel.de', 'x-act-as-role': 'admin' } })).status, 401);
});
