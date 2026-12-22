'use strict';
/**
 * One Chromium process, at most MAX_CONTEXTS browser contexts at the same time (the server has one CPU). Every
 * context belongs to one key: a person's session ("s:<user>") or a job ("j:<id>"), so nobody shares cookies.
 * Actions on one context run one after the other. A context left alone for IDLE_MS is closed.
 */
const { chromium } = require('playwright-core');
const guard = require('./guard');
const { createGate } = require('./gate');
const { Fail } = require('./errors');

const MAX_CONTEXTS = () => Number(process.env.MAX_CONTEXTS || 2);
const IDLE_MS = () => Number(process.env.IDLE_MS || 15 * 60_000);
// A signed-in portal ("p:<user>") is left open much shorter.
const PORTAL_IDLE_MS = () => Number(process.env.PORTAL_IDLE_MS || 3 * 60_000);
const idleFor = (key) => (key.startsWith('p:') ? PORTAL_IDLE_MS() : IDLE_MS());
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const ARGS = ['--disable-dev-shm-usage', '--disable-gpu', '--js-flags=--max-old-space-size=256'];
// A SharedWorker runs outside the page, so its requests pass the request guard by: no page gets one.
const noSharedWorker = () => { Object.defineProperty(window, 'SharedWorker', { value: undefined, writable: false, configurable: false }); };
// How long a session may take to sign out before it is dropped anyway.
const SIGN_OUT_MS = 5000;

// The service ends on a signal itself (server.js): the browser has to stay up until bank sessions are signed out.
const startChromium = (extra = []) => chromium.launch({ args: [...ARGS, ...extra], handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
let launch = startChromium;
const setLauncher = (fn) => { launch = fn || startChromium; };
let browserPromise = null;
const handles = new Map();
const waiters = [];
const freeListeners = [];
let used = 0;

const getBrowser = () => { if (!browserPromise) browserPromise = launch(); return browserPromise; };
async function closeBrowserIfIdle() {
  if (used > 0 || !browserPromise) return;
  const p = browserPromise; browserPromise = null;
  await (await p.catch(() => null))?.close().catch(() => {});
}

/**
 * Every request the page makes goes through the address guard. Playwright calls a route only for the first address of
 * a redirect chain, so the request is fetched here without following redirects: a redirect is checked as well, and the
 * browser then follows it as a new request that comes back through this guard. Downloads stay off.
 */
async function guardRoute(route, h) {
  const req = route.request(); const url = req.url();
  if (/^(data|blob|about):/.test(url) && !req.isNavigationRequest()) return route.continue();
  const checked = await guard.check(url);
  if (!checked.ok) return route.abort('blockedbyclient');
  if (h.net && !h.net.allow(req)) { h.capture?.blocked(req); return route.abort('blockedbyclient'); }
  // While a download click runs, possible files are streamed by us with a size limit, not buffered by the browser.
  if (h.capture?.wants(req)) return h.capture.take(route, h);
  let response;
  try { response = await route.fetch({ maxRedirects: 0, timeout: 20_000 }); } catch { h.net?.failed(req); return route.abort('failed'); }
  const status = response.status(); const location = response.headers().location;
  if (status >= 300 && status < 400 && location) {
    let next; try { next = new URL(location, url).href; } catch { return route.abort('blockedbyclient'); }
    if (!(await guard.check(next)).ok) return route.abort('blockedbyclient');
  }
  if (h.net && !h.net.allowStatus(req, status)) return route.abort('blockedbyclient');
  if (h.net?.strict() && status >= 300 && status < 400 && location) return bounce(route, h, req, new URL(location, url).href, status);
  return route.fulfill({ response });
}

/**
 * The browser follows a redirect without coming by here again from the second hop on. So a signed-in bank page never
 * gets one: a page load is sent on by a script, whose request is checked like any other; everything else is dropped.
 */
function bounce(route, h, req, next, status) {
  const repeats = req.method() !== 'GET' && req.method() !== 'HEAD' && (status === 307 || status === 308);
  if (!req.isNavigationRequest() || repeats || !h.net.allowRedirect(next)) return route.abort('blockedbyclient');
  const target = JSON.stringify(next).replace(/</g, '\\u003c');
  return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><script>location.replace(${target})</script>` });
}

class Handle {
  constructor(key, user) { this.key = key; this.user = user; this.page = null; this.context = null; this.chain = Promise.resolve(); this.timer = null; this.onClose = null; this.busy = 0; this.signedIn = null; this.secrets = null; this.net = null; this.capture = null; this.bank = false; this.expires = 0; this.lifetime = null; this.beforeClose = null; this.signedOut = false; this.browser = null; this.gate = null; }
  /** One action at a time on this context; touching it restarts the idle time. */
  run(fn) { this.touch(); this.busy += 1; const next = this.chain.then(fn, fn); this.chain = next.catch(() => {}); return next.finally(() => { this.busy -= 1; this.touch(); }); }
  /** Idle time counts only while nothing runs on this context. */
  touch() { clearTimeout(this.timer); this.timer = setTimeout(() => (this.busy ? this.touch() : close(this.key, 'idle')), idleFor(this.key)); this.timer.unref?.(); }
}

/** A bank sign-in gets its own Chromium whose only way out is a gate that shuts once signed in (gate.js). */
async function ownBrowser(h) {
  h.gate = await createGate();
  h.browser = await launch(h.gate.args);
  return h.browser;
}
async function dropOwnBrowser(h) {
  await h.browser?.close().catch(() => {});
  h.gate?.stop();
}

async function create(key, user, { bank = false } = {}) {
  const h = new Handle(key, user);
  h.bank = bank;
  try { await open(h, bank ? await ownBrowser(h) : await getBrowser()); } catch (e) { await dropOwnBrowser(h); throw e; }
  handles.set(key, h); h.touch();
  return h;
}

async function open(h, browser) {
  h.context = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin', userAgent: UA, viewport: { width: 1280, height: 900 }, acceptDownloads: false, serviceWorkers: 'block', permissions: [] });
  await h.context.addInitScript(noSharedWorker);
  await h.context.route('**/*', (route) => guardRoute(route, h));
  await h.context.routeWebSocket('**/*', (ws) => ws.close());
  h.context.on('page', (p) => {
    // A window opened by a download click is only passing through; the portal page stays.
    if (h.capture) { h.capture.pages.push(p); return; }
    // A link that opens a new tab continues there; the old tab is not needed any more.
    const old = h.page; h.page = p; p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(25_000);
    p.on('dialog', (d) => d.dismiss().catch(() => {}));
    if (old && old !== p) old.close().catch(() => {});
  });
  await h.context.newPage();
}

function takeSlot(timeoutMs) {
  return new Promise((resolve, reject) => {
    if (used < MAX_CONTEXTS()) { used += 1; return resolve(); }
    const w = { go: () => { used += 1; resolve(); }, timer: null };
    if (Number.isFinite(timeoutMs)) w.timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Fail('busy', 'Der Browser ist gerade ausgelastet. Bitte gleich noch einmal versuchen.')); }, timeoutMs);
    waiters.push(w);
    return undefined;
  });
}
function freeSlot() {
  used = Math.max(0, used - 1);
  const w = waiters.shift();
  if (w) { clearTimeout(w.timer); w.go(); } else { closeBrowserIfIdle(); freeListeners.forEach((f) => f()); }
}

/** The context for this key: the open one, or a new one once a slot is free. Waits at most timeoutMs. */
async function acquire(key, user, timeoutMs = 60_000, kind = {}) {
  const have = handles.get(key);
  if (have) { have.touch(); return have; }
  await takeSlot(timeoutMs);
  try { return await create(key, user, kind); } catch (e) { freeSlot(); throw e; }
}
/** Like acquire, but gives up at once when no slot is free (the job queue calls it again later). */
async function tryAcquire(key, user) {
  if (handles.has(key)) return handles.get(key);
  if (used >= MAX_CONTEXTS()) return null;
  return acquire(key, user, 0);
}
const existing = (key) => handles.get(key) || null;

async function close(key, reason = 'closed') {
  const h = handles.get(key); if (!h) return false;
  handles.delete(key); clearTimeout(h.timer); clearTimeout(h.lifetime);
  if (h.beforeClose) {
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r(false), SIGN_OUT_MS); });
    h.signedOut = await Promise.race([h.beforeClose().catch(() => false), late]);
    clearTimeout(timer);
  }
  await h.context?.close().catch(() => {});
  await dropOwnBrowser(h);
  try { h.onClose?.(reason); } catch { /* the caller's problem */ }
  freeSlot();
  return true;
}
async function closeAll() { for (const k of [...handles.keys()]) await close(k, 'shutdown'); await closeBrowserIfIdle(); }
/** Before the service stops: signs out of every open bank session, all at once and never longer than one sign-out. */
async function closeBankSessions() {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, SIGN_OUT_MS); });
  await Promise.race([Promise.all([...handles.values()].filter((h) => h.bank).map((h) => close(h.key, 'shutdown'))), late]);
  clearTimeout(timer);
}
const stats = () => ({ contexts: handles.size, max: MAX_CONTEXTS(), waiting: waiters.length, browser: !!browserPromise });
const onFree = (fn) => freeListeners.push(fn);

module.exports = { UA, acquire, tryAcquire, existing, close, closeAll, closeBankSessions, stats, onFree, setLauncher };
