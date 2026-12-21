'use strict';
/** What the answer says about a login that led nowhere, and how long a portal session stays. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, opts, pool } = require('./site/app');

let env;
const ok = { state: 'logged_in', sent: true };
const fail = (reason, sent = true, more = {}) => ({ state: 'failed', reason, sent, ...more });

test('setup', opts, async () => { env = await setup(); });

test('a dropped call without the password: unknown names the host of the same domain', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/csrf'), fail('unknown', true, { blockedHost: '127.0.0.1' }));
  assert.equal(env.posts().length + env.foreign.state.requests.length, 0);
  assert.deepEqual(await env.login('/csrf', { origins: [env.foreign.origin] }), ok);
});

test('sent stays true when a POST went to the portal after the click, even if something was stopped', opts, async () => {
  env.reset();
  assert.deepEqual(await env.login('/hashed-leak'), fail('origin_mismatch', true, { blockedHost: '127.0.0.1' }));
  assert.ok(!env.posts().some((q) => q.body.includes('Geh3im')));
  assert.equal(env.posts(env.foreign).length, 0);
});

test('a portal session left alone ends soon, the form session stays', opts, async () => {
  process.env.PORTAL_IDLE_MS = '1500';
  try {
    await env.call('/open', { url: env.portal.url('/nothing') });
    assert.deepEqual(await env.login('/login'), ok);
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(pool.existing('p:anna'), null); assert.ok(pool.existing('s:anna'));
    assert.equal((await env.read()).status, 409);
  } finally { delete process.env.PORTAL_IDLE_MS; await env.call('/close'); }
});

test('teardown', opts, async () => { await env.close(); });
