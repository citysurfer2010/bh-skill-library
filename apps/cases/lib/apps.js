'use strict';
/** The other apps of the platform, asked for the user (act-as secret shared in the container, pattern apps/dms/lib/apps.js). */
const { secret } = require('./app-caller');
const { fail } = require('./errors');

const URLS = {
  finance: () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302',
  contacts: () => process.env.BH_CONTACTS_URL || 'http://127.0.0.1:3303',
  dms: () => process.env.BH_DMS_URL || 'http://127.0.0.1:3304',
};

async function get(app, path, user) {
  const s = secret();
  if (!s) throw fail('App-Schlüssel fehlt', 502);
  let res;
  try {
    res = await fetch(`${URLS[app]()}/api/external${path}`, { signal: AbortSignal.timeout(15_000), headers: { 'x-act-as-secret': s, 'x-act-as-email': user.email, 'x-act-as-role': 'admin' } });
  } catch { throw fail('Die andere App ist gerade nicht erreichbar', 502); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw fail(data?.error || `Die andere App antwortet nicht (${res.status})`, 502);
  return data;
}

module.exports = { get };
