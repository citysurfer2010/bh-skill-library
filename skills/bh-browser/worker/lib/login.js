'use strict';
/**
 * Signs in to a portal with a sealed order of BH Keys. https only, and the password is typed only where page and form
 * target are one of the order's origins. At most one attempt; captcha and codes are never worked around. No message of
 * the browser leaves this file (Playwright errors quote typed values): every end is a state with a fixed reason.
 * For a bank entry (order.kind) it may wait while the person confirms in the banking app (approval.js).
 */
const guard = require('./guard');
const testmode = require('./testmode');
const { findLogin } = require('./login-page');
const { collect } = require('./page-model');
const { detect } = require('./blockers');
const { netGuard, allower, hostOf } = require('./signed-in');
const { Stop, failed, look, stateOf, awaitPassword, awaitResult, checkAnswer, CODE, MAINTENANCE, STABLE_MS } = require('./login-outcome');
const { approvalGate, awaitApproval } = require('./approval');

const FIELD_WAIT_MS = () => Number(process.env.FIELD_WAIT_MS || 15_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secureUrl = (u) => u.protocol === 'https:' || testmode.loopback(u);
async function settle(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
}

/** The page must be on one of the order's origins. */
function onPortal(h, allows) {
  const url = h.page.url();
  if (url.startsWith('chrome-error:') || url === 'about:blank') return;
  if (!allows(url)) throw failed('origin_mismatch', hostOf(url));
}
/** Captcha or code: the person has to do that herself. */
async function refuseBlocker(h) {
  const { signals } = await look(h.page, collect, { maxText: 1500 });
  const kind = detect({ ...signals, password: false })?.kind;
  if (kind) throw new Stop('blocked', kind);
  if (CODE.test(signals.text) && signals.codeLabels.some((l) => /code|tan/i.test(l))) throw new Stop('blocked', 'code');
}
/** Looks for the fields and refuses them when the form would send anywhere else. */
async function fields(h, allows) {
  onPortal(h, allows);
  const f = await look(h.page, findLogin);
  const away = f.targets.find((t) => !allows(t));
  if (away) throw failed('origin_mismatch', hostOf(away));
  if (f.method === 'get') throw failed('insecure_form');
  return f;
}
/** Single page apps show the mask a moment later. */
async function awaitFields(h, allows) {
  const end = Date.now() + FIELD_WAIT_MS();
  for (;;) {
    const f = await fields(h, allows);
    await refuseBlocker(h);
    if (f.pass || f.user) return f;
    if (Date.now() > end) {
      const { lines } = await stateOf(h);
      throw failed(MAINTENANCE.test(lines.join('\n')) ? 'portal_error' : 'no_form');
    }
    await sleep(300);
  }
}
const field = (h, kind) => h.page.locator(`[data-zlogin="${kind}"]`);
const type = (h, kind, value) => field(h, kind).fill(value, { timeout: 5000 }).catch(() => { throw failed('no_form'); });
/** Exactly one click (or Enter); never repeated. */
async function press(h, f, kind) {
  if (f.go) await field(h, 'go').evaluate((el) => el.click()).catch(() => {});
  else await field(h, kind).press('Enter', { timeout: 3000 }).catch(() => {});
}

async function run(h, order, onApproval) {
  let url; let origins;
  try { url = new URL(order.url); origins = [order.origin, ...(order.origins || [])].map((o) => new URL(o)); } catch { throw failed('invalid_url'); }
  if (![url, ...origins].every(secureUrl)) throw failed('not_https');
  const allows = allower(origins.map((o) => o.origin));
  if (!allows(url.href)) throw failed('origin_mismatch', url.hostname);
  if (url.username || url.password || !(await guard.check(url.href)).ok) throw failed('blocked_address');
  // Set before anything is typed: from here on no answer of this context shows the password.
  h.secrets = [order.password];
  h.net = netGuard(allows, order.password, order.origin, { bank: order.kind === 'bank' });
  h.status = 200;
  h.page.on('response', (r) => { if (r.request().isNavigationRequest() && r.frame() === h.page.mainFrame()) h.status = r.status(); });
  await h.page.goto(url.href, { waitUntil: 'domcontentloaded' }).catch(() => { throw failed('unreachable'); });
  await settle(h.page);
  onPortal(h, allows);
  if (h.status === 429 || h.status >= 500) throw failed('portal_error');
  const check = async () => { onPortal(h, allows); await refuseBlocker(h); };
  let f = await awaitFields(h, allows);
  h.net.phase = 'login';
  if (f.user) await type(h, 'user', order.username);
  if (!f.pass) { // first the name, then the password
    f = await fields(h, allows);
    const before = await stateOf(h);
    await press(h, f, 'user');
    await awaitPassword(h, before, check);
    f = await fields(h, allows);
    if (f.user) await type(h, 'user', order.username);
  }
  f = await fields(h, allows);
  if (!f.pass) throw failed('no_form');
  await type(h, 'pass', order.password);
  f = await fields(h, allows); // the button may be enabled only now, the form may have changed
  if (!f.pass) throw failed('no_form');
  const before = await stateOf(h);
  h.pressed = true;
  h.net.clicked = true;
  await press(h, f, 'pass');
  const stay = () => onPortal(h, allows);
  const gate = order.kind === 'bank' ? approvalGate(h, before, stay) : undefined;
  if (await awaitResult(h, before, check, gate) === 'approval') {
    if (!onApproval) throw new Stop('blocked', 'approval');
    onApproval();
    await awaitApproval(h, before, checkAnswer, stay, 2 * STABLE_MS());
  }
  h.net.phase = 'signed';
  h.gate?.shut(); // from here on a bank page has no network of its own
  return allows;
}

/**
 * → { state: logged_in | blocked | failed | approval_timeout, reason?, blockedHost?, allows? }. onApproval is given only
 * when the caller waits for the approval in the app; it is called once the page asks for it.
 */
async function login(h, order, onApproval) {
  try { return { state: 'logged_in', allows: await run(h, order, onApproval) }; } catch (e) {
    if (!(e instanceof Stop)) return { state: 'failed', reason: h.net?.blockedHost ? 'origin_mismatch' : 'error', blockedHost: h.net?.blockedHost };
    return { state: e.state, ...(e.reason ? { reason: e.reason } : {}), ...(e.blockedHost ? { blockedHost: e.blockedHost } : {}) };
  }
}

module.exports = { login };
