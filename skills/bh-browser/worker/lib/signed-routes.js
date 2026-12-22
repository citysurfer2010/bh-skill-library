'use strict';
/**
 * The portal session of a user ("p:<user>"), apart from the form session: signed in with a sealed order of BH Keys and
 * reachable only with the random session id that the login hands out. The caller must end it with close {session} when
 * it is done; left alone it ends after 3 minutes (pool.js).
 *
 * A bank entry may wait for the approval in the app. That is two-step, so no call takes longer than before: the login
 * answers { state: "awaiting_approval", pending } and { pending } asks how it went. A bank session lasts 10 minutes at
 * most and is signed out before it is dropped.
 */
const crypto = require('crypto');
const { login } = require('./login');
const { loginSignals } = require('./login-page');
const bankRules = require('./bank');
const { APPROVAL_MS } = require('./approval');
const { unseal } = require('./seal');
const { Fail } = require('./errors');

const SLOT_WAIT_MS = () => Number(process.env.LOGIN_SLOT_MS || 15_000);
// Slot wait plus this stays below the bridge's 100 seconds.
const TOTAL_MS = () => Number(process.env.LOGIN_TOTAL_MS || 75_000);
const portalKey = (user) => `p:${user}`;
const same = (a, b) => typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** In the page: presses the first control one can see whose whole label signs out. */
function pressSignOut() {
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  [...document.querySelectorAll('a, button, [role=button], [role=menuitem]')]
    .find((el) => shown(el) && [el.innerText, el.getAttribute('aria-label')].some((l) => /^\s*(abmelden|ausloggen|log ?out|sign ?out)\s*$/i.test(l || '')))?.click();
}

function createSignedRoutes({ db, pool, loginKey }) {
  const running = new Set();
  const pending = new Map(); // user → the sign-in that waits for the approval in the app
  const useNonce = (nonce, expires) => db.useNonce(nonce, expires);
  const failed = (reason) => ({ state: 'failed', reason, sent: false });

  /** → late: resolves when the time is up. restart() gives the wait for the approval its own limit. */
  function deadline() {
    let timer; let resolve;
    const late = new Promise((r) => { resolve = r; });
    const restart = (ms, result) => { clearTimeout(timer); timer = setTimeout(() => resolve(result), ms); };
    restart(TOTAL_MS(), { state: 'failed', reason: 'unknown' });
    return { late, restart, stop: () => clearTimeout(timer) };
  }

  /** Sign out at the bank before the page is dropped: only the button that says so. → did the page confirm it? */
  const signOut = (h) => async () => {
    const out = await h.page.evaluate(loginSignals);
    if (!out.logout) return false;
    // Refused by the route guard or stopped at the gate.
    const dropped = () => h.net.refusals + (h.gate?.refused || 0);
    const refused = dropped();
    h.net.signingOut = true;
    try {
      await h.page.evaluate(pressSignOut).catch(() => {});
      for (const end = Date.now() + 3500; Date.now() < end;) {
        await new Promise((r) => setTimeout(r, 200));
        const now = await h.page.evaluate(loginSignals).catch(() => null);
        if (!now?.ready || now.logout || h.page.url().startsWith('chrome-error:')) continue;
        // Calls that end the session may still be on their way.
        await h.page.waitForLoadState('networkidle', { timeout: 500 }).catch(() => {});
        return dropped() === refused;
      }
      return false;
    } finally { h.net.signingOut = false; }
  };

  function keep(h, allows) {
    h.signedIn = { allows, session: crypto.randomBytes(24).toString('base64url') };
    if (h.bank) {
      h.expires = Date.now() + bankRules.lifetimeMs();
      h.beforeClose = signOut(h);
      h.onClose = () => console.log(`[bh-browser] bank session closed, signed out: ${h.signedOut ? 'yes' : 'no'}`);
      h.lifetime = setTimeout(() => { if (pool.existing(h.key) === h) pool.close(h.key, 'expired'); }, bankRules.lifetimeMs());
      h.lifetime.unref?.();
    }
    return h.signedIn.session;
  }

  /** One sign-in from the sealed order to its end. */
  async function attempt(user, order, onApproval) {
    let result = { state: 'failed', reason: 'error' }; let h = null;
    try {
      await pool.close(portalKey(user), 'closed');
      h = await pool.acquire(portalKey(user), user, SLOT_WAIT_MS(), { bank: order.kind === 'bank' });
      const limit = deadline();
      const waiting = onApproval && (() => { limit.restart(APPROVAL_MS() + 15_000, { state: 'approval_timeout' }); onApproval(); });
      result = await Promise.race([h.run(() => login(h, order, waiting)), limit.late]).finally(limit.stop);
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
    if (allows) answer.session = keep(h, allows);
    console.log(`[bh-browser] login ${order.id.replace(/[^\w-]/g, '').slice(0, 64)} ${answer.state} ${answer.reason || ''}`.trim());
    return answer;
  }

  /** How a sign-in that waits for the approval went. The final answer is handed out once. */
  function ask(user, id) {
    const p = pending.get(user);
    if (!p || !same(p.id, id)) throw new Fail('state', 'Diese Anmeldung gibt es nicht (mehr).');
    if (!p.answer) return { state: 'awaiting_approval', pending: p.id, sent: true };
    pending.delete(user);
    return p.answer;
  }

  /** A login always starts in a fresh context; anything but logged_in leaves no page behind. */
  async function signIn(user, body) {
    if (body.pending !== undefined) return ask(user, body.pending);
    const { order, reason } = unseal(body.sealed, { key: loginKey, user, useNonce });
    if (!order) return failed(reason);
    if (running.has(user)) return failed('busy');
    running.add(user); pending.delete(user);
    if (order.kind !== 'bank' || body.await_approval !== true) return attempt(user, order);
    const p = { id: crypto.randomBytes(24).toString('base64url'), answer: null };
    let asked;
    const approval = new Promise((resolve) => { asked = resolve; });
    let waits = false;
    const done = attempt(user, order, () => {
      waits = true; pending.set(user, p);
      asked({ state: 'awaiting_approval', pending: p.id, sent: true, waitSeconds: Math.round(APPROVAL_MS() / 1000) });
    }).then((answer) => {
      // The one who started the login is gone by now: kept a minute for the next question.
      if (waits) { p.answer = answer; setTimeout(() => { if (pending.get(user) === p) pending.delete(user); }, 60_000).unref?.(); }
      return answer;
    });
    return Promise.race([approval, done]);
  }

  /** → the signed-in handle, only with its session id. */
  function portal(user, session) {
    const h = pool.existing(portalKey(user));
    if (!h?.signedIn || !same(h.signedIn.session, session) || (h.expires && Date.now() >= h.expires)) throw new Fail('state', 'Diese Portalsitzung gibt es nicht (mehr). Zuerst browser_login.');
    return h;
  }

  return { login: signIn, portal, key: portalKey };
}

module.exports = { createSignedRoutes };
