'use strict';
/** The other apps of the platform, asked for the person (act-as secret shared in the container, pattern apps/properties/lib/apps.js). */
const fs = require('fs');
const path = require('path');
const { secret } = require('./app-caller');
const { fail } = require('./errors');

const USUAL = { contacts: 3303, dms: 3304, properties: 3500 };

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

async function call(app, method, route, user, body) {
  const s = secret();
  if (!s) throw fail('App-Schlüssel fehlt', 502);
  const base = urlOf(app);
  if (!base) throw fail('Die andere App ist hier nicht eingerichtet', 502);
  let res;
  try {
    res = await fetch(`${base}/api/external${route}`, {
      method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000),
      headers: { 'content-type': 'application/json', 'x-act-as-secret': s, 'x-act-as-email': user.email, 'x-act-as-role': 'admin' },
    });
  } catch { throw fail('Die andere App ist gerade nicht erreichbar', 502); }
  const data = await res.json().catch(() => null);
  // 502 to the outside; what the other app said stays on the error for callers that must tell a final refusal from a passing one
  if (!res.ok || !data) throw Object.assign(fail(data?.error || `Die andere App antwortet nicht (${res.status})`, 502), { upstream: res.status, upstreamCode: data?.code });
  return data;
}
const get = (app, route, user) => call(app, 'GET', route, user);

module.exports = { call, get, urlOf };
