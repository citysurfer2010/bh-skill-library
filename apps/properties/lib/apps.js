'use strict';
/**
 * The other apps of the platform, asked for the user (act-as secret shared in the container, pattern apps/dms/lib/apps.js).
 * Address: BH_<APP>_URL, else the port bhapp gave the neighbour (/apps/<app>/app.json, beside our DATA_DIR), else the platform's
 * usual port. bhapp assigns ports in the order of deployment, so BH Vorgänge has no usual port.
 */
const fs = require('fs');
const path = require('path');
const { secret } = require('./app-caller');
const { fail } = require('./errors');

const USUAL = { finance: 3302, contacts: 3303, dms: 3304, dispatch: 3307 };

function urlOf(app, env = process.env) {
  const set = env[`BH_${app.toUpperCase()}_URL`];
  if (set) return set;
  if (env.DATA_DIR) {
    try {
      const { port } = JSON.parse(fs.readFileSync(path.join(env.DATA_DIR, '..', '..', app, 'app.json'), 'utf8'));
      if (Number.isInteger(port)) return `http://127.0.0.1:${port}`;
    } catch { /* not deployed by bhapp */ }
  }
  return USUAL[app] ? `http://127.0.0.1:${USUAL[app]}` : null;
}

async function ask(app, route, user, body, { method = body ? 'POST' : 'GET', timeout = 15_000 } = {}) {
  const s = secret();
  if (!s) throw fail('App-Schlüssel fehlt', 502);
  const base = urlOf(app);
  if (!base) throw fail('Die andere App ist hier nicht eingerichtet', 502);
  let res;
  try {
    res = await fetch(`${base}/api/external${route}`, { signal: AbortSignal.timeout(timeout), method, ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { 'x-act-as-secret': s, 'x-act-as-email': user.email, 'x-act-as-role': 'admin', ...(body ? { 'content-type': 'application/json' } : {}) } });
  } catch { throw fail('Die andere App ist gerade nicht erreichbar', 502); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw fail(data?.error || `Die andere App antwortet nicht (${res.status})`, 502);
  return data;
}

const get = (app, route, user, timeout) => ask(app, route, user, undefined, { timeout });
const post = (app, route, body, user, timeout) => ask(app, route, user, body, { timeout });
const patch = (app, route, body, user) => ask(app, route, user, body, { method: 'PATCH' });

module.exports = { get, post, patch, urlOf };
