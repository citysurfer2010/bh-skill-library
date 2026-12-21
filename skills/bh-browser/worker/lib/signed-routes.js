'use strict';
/**
 * The portal session of a user ("p:<user>"), apart from the form session: signed in with a sealed order of BH Keys and
 * reachable only with the random session id that the login hands out. The caller must end it with close {session} when
 * it is done; left alone it ends after 3 minutes (pool.js).
 */
const crypto = require('crypto');
const { login } = require('./login');
const { unseal } = require('./seal');
const { Fail } = require('./errors');

const SLOT_WAIT_MS = () => Number(process.env.LOGIN_SLOT_MS || 15_000);
// Slot wait plus this stays below the bridge's 100 seconds.
const TOTAL_MS = () => Number(process.env.LOGIN_TOTAL_MS || 75_000);
const portalKey = (user) => `p:${user}`;
const same = (a, b) => typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function createSignedRoutes({ db, pool, loginKey }) {
  const running = new Set();
  const useNonce = (nonce, expires) => db.useNonce(nonce, expires);
  const failed = (reason) => ({ state: 'failed', reason, sent: false });

  function deadline() {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ state: 'failed', reason: 'unknown' }), TOTAL_MS()); });
    return { late, stop: () => clearTimeout(timer) };
  }

  /** A login always starts in a fresh context; anything but logged_in leaves no page behind. */
  async function signIn(user, sealed) {
    const { order, reason } = unseal(sealed, { key: loginKey, user, useNonce });
    if (!order) return failed(reason);
    if (running.has(user)) return failed('busy');
    running.add(user);
    let result = { state: 'failed', reason: 'error' }; let h = null;
    try {
      await pool.close(portalKey(user), 'closed');
      h = await pool.acquire(portalKey(user), user, SLOT_WAIT_MS());
      const limit = deadline();
      result = await Promise.race([h.run(() => login(h, order)), limit.late]).finally(limit.stop);
    } catch (e) {
      result = { state: 'failed', reason: e.code === 'busy' ? 'busy' : 'error' };
    } finally {
      if (result.state !== 'logged_in') await pool.close(portalKey(user), 'closed');
      running.delete(user);
    }
    const { allows, ...answer } = result;
    // "sent": the password may have reached the portal, whatever the outcome. false only when the guard stopped its
    // request and no POST went to an allowed host after the click.
    answer.sent = !!(h?.net?.sends || (h?.pressed && (!h.net.flags.stopped || h.net.posted)));
    if (answer.reason === 'unknown' && !answer.blockedHost && h?.net?.siblingHost) answer.blockedHost = h.net.siblingHost;
    if (allows) { h.signedIn = { allows, session: crypto.randomBytes(24).toString('base64url') }; answer.session = h.signedIn.session; }
    console.log(`[bh-browser] login ${order.id.replace(/[^\w-]/g, '').slice(0, 64)} ${answer.state} ${answer.reason || ''}`.trim());
    return answer;
  }

  /** → the signed-in handle, only with its session id. */
  function portal(user, session) {
    const h = pool.existing(portalKey(user));
    if (!h?.signedIn || !same(h.signedIn.session, session)) throw new Fail('state', 'Diese Portalsitzung gibt es nicht (mehr). Zuerst browser_login.');
    return h;
  }

  return { login: signIn, portal, key: portalKey };
}

module.exports = { createSignedRoutes };
