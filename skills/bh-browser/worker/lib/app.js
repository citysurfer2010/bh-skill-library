'use strict';
/**
 * HTTP of the browser service. Reachable only inside its own network; every call carries the shared key and the
 * user (x-user) the gateway signed in. Sessions and jobs are always the caller's own.
 */
const http = require('http');
const crypto = require('crypto');
const pool = require('./pool');
const actions = require('./actions');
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

function createApp({ token, dataDir }) {
  const db = dbmod.open(dataDir); db.markRestart();
  const jobs = createJobs({ db, pool });
  const sessionKey = (user) => `s:${user}`;
  /** The person's own session. Reading, filling and the like need an open page first. */
  const inSession = async (user, fn, create = false) => {
    const h = create ? await pool.acquire(sessionKey(user), user) : pool.existing(sessionKey(user));
    if (!h) throw new Fail('state', 'Es ist keine Seite offen. Zuerst browser_open aufrufen.');
    return h.run(() => fn(h));
  };
  const routes = {
    'POST /open': (u, b) => inSession(u, (h) => actions.open(h, b.url), true),
    'POST /read': (u) => inSession(u, (h) => actions.read(h)),
    'POST /screenshot': (u, b) => (b.jobId ? jobs.status(u, b.jobId, true).screenshot || Promise.reject(new Fail('state', 'Noch kein Bildschirmfoto.')) : inSession(u, (h) => actions.screenshot(h))),
    'POST /fill': (u, b) => inSession(u, (h) => actions.fill(h, b.fields)),
    'POST /upload': (u, b) => inSession(u, (h) => actions.upload(h, b)),
    'POST /click': (u, b) => inSession(u, (h) => actions.click(h, b)),
    'POST /submit': (u, b) => (b.jobId ? jobs.submit(u, b.jobId, b) : inSession(u, (h) => actions.submit(h, b))),
    'POST /close': async (u) => ({ closed: await pool.close(sessionKey(u), 'closed') }),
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
  server.on('close', () => { clearInterval(timer); pool.closeAll().finally(() => db.close()); });
  return { server, jobs, db };
}

module.exports = { createApp };
