'use strict';
/** Starts the worker against the local test portal, with the test switch on, and records everything it logs. */
process.env.NODE_ENV = 'test'; process.env.BH_BROWSER_TEST_LOOPBACK = '1';
Object.assign(process.env, { LOGIN_WAIT_MS: '5000', FIELD_WAIT_MS: '3000', LOGIN_SLOT_MS: '1500', DOWNLOAD_WAIT_MS: '4000', MAX_DOWNLOAD: '2000' });
const fs = require('fs');
const os = require('os');
const path = require('path');
const portalSite = require('./portal');
const { KEY, seal, order } = require('./seal');
const { createApp } = require('../../lib/app');
const pool = require('../../lib/pool');

let hasChromium = true;
try { require('playwright-core'); } catch { hasChromium = false; }
const opts = { skip: hasChromium ? false : 'playwright-core fehlt: im Playwright-Container ausführen' };

const logs = [];
for (const name of ['log', 'error', 'warn', 'info']) { const real = console[name]; console[name] = (...a) => { logs.push(a.join(' ')); real(...a); }; }

async function setup() {
  const sites = await portalSite.start();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-browser-login-'));
  const app = createApp({ token: 'testkey', dataDir, loginKey: KEY });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const answers = [];
  const call = async (route, body = {}, user = 'anna') => {
    const res = await fetch(base + route, { method: 'POST', headers: { authorization: 'Bearer testkey', 'x-user': user, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = { status: res.status, ...(await res.json()) };
    answers.push(JSON.stringify(out));
    return out;
  };
  const sealed = (p, over = {}) => seal(order({ origin: sites.portal.origin, url: sites.portal.url(p), username: portalSite.USER, password: portalSite.SECRET, ...over }));
  let session;
  // → {state, reason?, sent, blockedHost?}; the session id is kept for the calls that need it.
  const login = async (p, over) => { const { status, session: id, ...rest } = await call('/login', { sealed: sealed(p, over) }); if (id) session = id; return rest; };
  const read = (route = '/read', body = {}) => call(route, { session, ...body });
  const reset = () => { sites.portal.state.requests.length = 0; sites.foreign.state.requests.length = 0; };
  const posts = (site = sites.portal) => site.state.requests.filter((r) => r.method === 'POST');
  const close = async () => { app.server.close(); sites.close(); await pool.closeAll(); };
  return { ...sites, app, dataDir, call, sealed, login, read, session: () => session, reset, posts, close, answers, logs };
}
module.exports = { setup, opts, pool, ...portalSite };
