'use strict';
/**
 * HTTP of the browser service. Reachable only inside its own network; every call carries the shared key and the
 * user (x-user) the gateway signed in. Sessions and jobs are always the caller's own.
 */
const http = require('http');
const crypto = require('crypto');
const pool = require('./pool');
const actions = require('./actions');
const signedIn = require('./signed-in');
const { download } = require('./download');
const testmode = require('./testmode');
const { createSignedRoutes } = require('./signed-routes');
const { loadKey } = require('./seal');
const dbmod = require('./db');
const { createJobs } = require('./jobs');
const { Fail, STATUS } = require('./errors');

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
async function readBody(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 20e6) throw new Fail('input', 'Anfrage zu groß'); }
  try { return s ? JSON.parse(s) : {}; } catch { throw new Fail('input', 'Kein gültiges JSON'); }
}

function createApp({ token, dataDir, loginKey = loadKey() }) {
  testmode.refuseOutsideTests();
  const db = dbmod.open(dataDir); db.markRestart();
  const jobs = createJobs({ db, pool });
  const sessionKey = (user) => `s:${user}`;
  const signed = createSignedRoutes({ db, pool, loginKey });
  /** One action on a context; whatever a page with a password shows, it is taken out of answers and errors. */
  const on = (h, fn) => h.run(async () => {
    try { const out = await fn(h); return h.secrets ? signedIn.redact(out, h.secrets) : out; } catch (e) {
      if (h.secrets) e.message = signedIn.redact(e.message, h.secrets);
      throw e;
    }
  });
  /** The person's own session for forms. Reading, filling and the like need an open page first. */
  const inSession = async (user, fn, create = false) => {
    const h = create ? await pool.acquire(sessionKey(user), user) : pool.existing(sessionKey(user));
    if (!h) throw new Fail('state', 'Es ist keine Seite offen. Zuerst browser_open aufrufen.');
    return on(h, fn);
  };
  // With "session" a call works on the signed-in portal, without it on the form session; neither reaches the other.
  const looking = (u, b, fn, create) => (b.session === undefined ? inSession(u, fn, create) : on(signed.portal(u, b.session), fn));
  const writing = (u, b, fn) => (b.session === undefined ? inSession(u, fn) : signedIn.refuseWrite());
  /** In the portal session only addresses of the portal itself, also after a redirect. */
  const openIn = async (h, url) => {
    if (h.signedIn && !h.signedIn.allows(url)) throw new Fail('input', 'In der Portalsitzung gehen nur Adressen des Portals.');
    const page = await actions.open(h, url);
    if (h.signedIn && !h.signedIn.allows(h.page.url())) { await h.page.goto('about:blank').catch(() => {}); throw new Fail('input', 'Die Seite leitet aus dem Portal hinaus.'); }
    return page;
  };
  const routes = {
    'POST /open': (u, b) => looking(u, b, (h) => openIn(h, b.url), true),
    'POST /login': (u, b) => signed.login(u, b),
    'POST /download': async (u, b) => on(signed.portal(u, b.session), (h) => download(h, b, pool.UA)),
    'POST /read': async (u, b) => looking(u, b, async (h) => ({ ...(await actions.read(h, b)), ...(h.bank && h.net.refused.length ? { blockedRequests: h.net.refused } : {}) })),
    'POST /screenshot': async (u, b) => (b.jobId ? jobs.status(u, b.jobId, true).screenshot || Promise.reject(new Fail('state', 'Noch kein Bildschirmfoto.')) : looking(u, b, (h) => actions.screenshot(h))),
    'POST /fill': async (u, b) => writing(u, b, (h) => actions.fill(h, b.fields)),
    'POST /upload': async (u, b) => writing(u, b, (h) => actions.upload(h, b)),
    'POST /click': async (u, b) => looking(u, b, (h) => actions.click(h, b)),
    'POST /submit': async (u, b) => (b.jobId ? jobs.submit(u, b.jobId, b) : writing(u, b, (h) => actions.submit(h, b))),
    'POST /close': async (u, b) => {
      if (b.session === undefined) return { closed: await pool.close(sessionKey(u), 'closed') };
      const h = signed.portal(u, b.session);
      const closed = await pool.close(signed.key(u), 'closed');
      // A bank session tells whether the bank was signed out before the page was dropped.
      return { closed, ...(h.bank ? { signedOut: h.signedOut } : {}) };
    },
    'POST /job/start': (u, b) => jobs.start(u, b),
    'POST /job/status': async (u, b) => jobs.status(u, b.jobId, b.screenshot !== false),
    'POST /job/list': async (u) => ({ jobs: jobs.list(u) }),
    'POST /job/cancel': (u, b) => jobs.cancel(u, b.jobId),
  };
  const timer = setInterval(() => { try { jobs.cleanup(); } catch { /* next hour */ } }, 3600_000); timer.unref();

  const server = http.createServer(async (req, res) => {
    const key = `${req.method} ${req.url.split('?')[0]}`;
    if (key === 'GET /health') return send(res, 200, { ok: true, ...pool.stats() });
    if (!token || !same(String(req.headers.authorization || ''), `Bearer ${token}`)) return send(res, 401, { error: 'Schlüssel fehlt oder falsch' });
    const user = String(req.headers['x-user'] || '');
    if (!/^[a-z0-9._-]{1,64}$/.test(user)) return send(res, 400, { error: 'x-user fehlt oder ist ungültig', code: 'input' });
    const fn = routes[key]; if (!fn) return send(res, 404, { error: 'unbekannt' });
    try { return send(res, 200, await fn(user, await readBody(req))); } catch (e) { return send(res, STATUS[e.code] || 502, { error: e.message, code: e.code || 'error' }); }
  });
  server.on('close', () => { clearInterval(timer); jobs.stop(); pool.closeAll().finally(() => db.close()); });
  return { server, jobs, db };
}

module.exports = { createApp };
