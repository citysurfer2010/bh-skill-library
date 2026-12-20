'use strict';
/**
 * One Chromium process, at most MAX_CONTEXTS browser contexts at the same time (the server has one CPU). Every
 * context belongs to one key: a person's session ("s:<user>") or a job ("j:<id>"), so nobody shares cookies.
 * Actions on one context run one after the other. A context left alone for IDLE_MS is closed.
 */
const { chromium } = require('playwright-core');
const guard = require('./guard');
const { Fail } = require('./errors');

const MAX_CONTEXTS = () => Number(process.env.MAX_CONTEXTS || 2);
const IDLE_MS = () => Number(process.env.IDLE_MS || 15 * 60_000);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const ARGS = ['--disable-dev-shm-usage', '--disable-gpu', '--js-flags=--max-old-space-size=256'];

let launch = () => chromium.launch({ args: ARGS });
const setLauncher = (fn) => { launch = fn || (() => chromium.launch({ args: ARGS })); };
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
async function guardRoute(route) {
  const req = route.request(); const url = req.url();
  if (/^(data|blob|about):/.test(url) && !req.isNavigationRequest()) return route.continue();
  const checked = await guard.check(url);
  if (!checked.ok) return route.abort('blockedbyclient');
  let response;
  try { response = await route.fetch({ maxRedirects: 0, timeout: 20_000 }); } catch { return route.abort('failed'); }
  const status = response.status(); const location = response.headers().location;
  if (status >= 300 && status < 400 && location) {
    let next; try { next = new URL(location, url).href; } catch { return route.abort('blockedbyclient'); }
    if (!(await guard.check(next)).ok) return route.abort('blockedbyclient');
  }
  return route.fulfill({ response });
}

class Handle {
  constructor(key, user) { this.key = key; this.user = user; this.page = null; this.context = null; this.chain = Promise.resolve(); this.timer = null; this.onClose = null; this.busy = 0; }
  /** One action at a time on this context; touching it restarts the idle time. */
  run(fn) { this.touch(); this.busy += 1; const next = this.chain.then(fn, fn); this.chain = next.catch(() => {}); return next.finally(() => { this.busy -= 1; this.touch(); }); }
  /** Idle time counts only while nothing runs on this context. */
  touch() { clearTimeout(this.timer); this.timer = setTimeout(() => (this.busy ? this.touch() : close(this.key, 'idle')), IDLE_MS()); this.timer.unref?.(); }
}

async function create(key, user) {
  const h = new Handle(key, user);
  const browser = await getBrowser();
  h.context = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin', userAgent: UA, viewport: { width: 1280, height: 900 }, acceptDownloads: false, serviceWorkers: 'block', permissions: [] });
  await h.context.route('**/*', guardRoute);
  await h.context.routeWebSocket('**/*', (ws) => ws.close());
  h.context.on('page', (p) => {
    // A link that opens a new tab continues there; the old tab is not needed any more.
    const old = h.page; h.page = p; p.setDefaultTimeout(15_000); p.setDefaultNavigationTimeout(25_000);
    p.on('dialog', (d) => d.dismiss().catch(() => {}));
    if (old && old !== p) old.close().catch(() => {});
  });
  await h.context.newPage();
  handles.set(key, h); h.touch();
  return h;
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
async function acquire(key, user, timeoutMs = 60_000) {
  const have = handles.get(key);
  if (have) { have.touch(); return have; }
  await takeSlot(timeoutMs);
  try { return await create(key, user); } catch (e) { freeSlot(); throw e; }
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
  handles.delete(key); clearTimeout(h.timer);
  await h.context?.close().catch(() => {});
  try { h.onClose?.(reason); } catch { /* the caller's problem */ }
  freeSlot();
  return true;
}
async function closeAll() { for (const k of [...handles.keys()]) await close(k, 'shutdown'); await closeBrowserIfIdle(); }
const stats = () => ({ contexts: handles.size, max: MAX_CONTEXTS(), waiting: waiters.length, browser: !!browserPromise });
const onFree = (fn) => freeListeners.push(fn);

module.exports = { acquire, tryAcquire, existing, close, closeAll, stats, onFree, setLauncher };
